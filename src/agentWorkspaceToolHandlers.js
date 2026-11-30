/** Workspace-related agent tools, bound to the current turn's authorized scope. */
export function createAgentWorkspaceToolHandlers({
  workspace,
  workspaceService,
  user,
  session,
  codeExecution,
  resolvedQuestion,
  getLastBusinessDataset,
  getLastIndicator,
  buildArtifactTitle,
  generatedCodeArtifacts,
  generatedWorkspaceArtifactIds,
  emit,
  validateAnalysisOutputsAsync,
  onAnalysisValidated = null,
  requireAnalysisReport = false,
  getEvidenceArtifactIds = () => [],
}) {
  return {
    async listWorkspaceArtifacts() {
      if (!workspace || !workspaceService) return { artifacts: [] };
      const artifacts = workspaceService.listArtifactsAsync
        ? await workspaceService.listArtifactsAsync({ workspaceId: workspace.id, userId: user.id })
        : workspaceService.listArtifacts({ workspaceId: workspace.id, userId: user.id });
      const visible = artifacts.filter((artifact) => artifact.artifactType !== 'PROCESS_STEP');
      return {
        workspace,
        artifacts: await Promise.all(visible.map(async (artifact) => {
          const full = workspaceService.getArtifactAsync
            ? await workspaceService.getArtifactAsync({ artifactId: artifact.id, userId: user.id })
            : workspaceService.getArtifact({ artifactId: artifact.id, userId: user.id });
          return {
            ...artifact,
            columns: full?.payload?.data?.columns?.map((column) => ({
              name: column.name,
              bizName: column.bizName,
              showType: column.showType ?? column.type,
              unit: column.unit ?? '',
            })) ?? [],
            sampleRows: full?.payload?.data?.rows?.slice(0, 5) ?? [],
            format: full?.metadata?.format ?? full?.payload?.format ?? null,
          };
        })),
      };
    },
    async transformWorkspaceArtifact(args) {
      if (!workspaceService) throw new Error('workspace service is not configured');
      const artifact = workspaceService.transformArtifactAsync
        ? await workspaceService.transformArtifactAsync({
          artifactId: args.artifactId,
          userId: user.id,
          operation: args.operation,
          params: args.params ?? {},
        })
        : await workspaceService.transformArtifact({
          artifactId: args.artifactId,
          userId: user.id,
          operation: args.operation,
          params: args.params ?? {},
        });
      emit({ type: 'workspace_updated', workspaceId: artifact.workspaceId, artifactId: artifact.id });
      return {
        artifactId: artifact.id,
        title: artifact.title,
        version: artifact.currentVersion,
        rowCount: artifact.metadata?.rowCount ?? 0,
        columns: artifact.payload?.data?.columns ?? [],
        sampleRows: artifact.payload?.data?.rows?.slice(0, 10) ?? [],
        parentArtifactIds: artifact.metadata?.parentArtifactIds ?? [],
        summary: `已生成派生结果「${artifact.title}」，来源 artifact ${artifact.metadata?.derivedFromArtifactId ?? '-'}`,
      };
    },
    async executeAnalysisCode(args) {
      if (!workspace || !codeExecution) throw new Error('analysis code execution is not configured');
      if (String(args.language ?? 'python').toLowerCase() !== 'python') {
        throw new Error('only Python analysis code is currently supported');
      }
      const allowed = new Set(getEvidenceArtifactIds().map(String));
      const sourceArtifacts = [];
      for (const artifactId of args.inputArtifactIds ?? []) {
        const artifact = await (workspaceService.getArtifactAsync
          ? workspaceService.getArtifactAsync({ artifactId, userId: user.id })
          : workspaceService.getArtifact({ artifactId, userId: user.id }));
        if (Number(artifact.sessionId) !== Number(session.id)) throw new Error('不能使用其他会话的分析证据');
        if (requireAnalysisReport && !allowed.has(String(artifactId))) throw new Error('正式报告只能引用本轮已执行查询的证据快照');
        sourceArtifacts.push(artifact);
      }
      const result = await codeExecution.run({
        userId: user.id,
        workspaceId: workspace.id,
        sessionId: session.id,
        code: args.code,
        inputArtifactIds: args.inputArtifactIds ?? [],
        outputFiles: args.outputFiles ?? [],
        stageForValidation: requireAnalysisReport,
        timeoutSeconds: args.timeoutSeconds,
        purpose: args.purpose ?? '',
        artifactPrefix: buildArtifactTitle(resolvedQuestion, {
          fallback: getLastBusinessDataset()?.name ?? getLastIndicator()?.name ?? '问数产物',
        }),
      });
      if (result.codeArtifactId) generatedWorkspaceArtifactIds.push(result.codeArtifactId);
      const validationWorkspace = { getArtifactAsync: input => workspaceService.getArtifactAsync
        ? workspaceService.getArtifactAsync({ ...input, allowPending: true })
        : workspaceService.getArtifact({ ...input, allowPending: true }) };
      const analysis = await validateAnalysisOutputsAsync({
        workspace: validationWorkspace,
        outputs: result.outputs,
        userId: user.id,
        requireReport: requireAnalysisReport,
        requireSourceEvidence: requireAnalysisReport,
        sourceArtifacts,
      });
      if (requireAnalysisReport && (!result.success || !analysis?.valid)) {
        await workspaceService.quarantineArtifactsAsync?.(result.outputs.map(item => item.artifactId), user.id);
        throw Object.assign(new Error(analysis?.issues?.map(item => item.message).join('；') || '报告缺少可验证的分析产物'), { code: 'REPORT_EVIDENCE_INVALID' });
      }
      if (requireAnalysisReport && analysis?.valid) {
        // Keep raw generated files private; publish only canonical verified output.
        await workspaceService.quarantineArtifactsAsync?.(result.outputs.map(item => item.artifactId), user.id);
        const published = [];
        for (const [format, content] of [['json', JSON.stringify({ ...analysis.normalized, evidence: analysis.evidence }, null, 2)],
          ['md', analysis.report]]) {
          const input = { workspaceId: workspace.id, sessionId: session.id, userId: user.id,
            title: format === 'json' ? 'analysis.json' : '分析报告.md', format, content,
            mimeType: format === 'json' ? 'application/json' : 'text/markdown',
            inputArtifactIds: args.inputArtifactIds, runId: result.runId,
            source: { type: 'VERIFIED_ANALYSIS', evidence: analysis.evidence } };
          const artifact = workspaceService.createFileArtifactAsync
            ? await workspaceService.createFileArtifactAsync(input) : workspaceService.createFileArtifact(input);
          published.push({ artifactId: artifact.id, fileName: input.title, format });
        }
        result.outputs = published;
      }
      for (const output of result.outputs) {
        generatedCodeArtifacts.push(output);
        generatedWorkspaceArtifactIds.push(output.artifactId);
        emit({ type: 'workspace_updated', workspaceId: workspace.id, artifactId: output.artifactId });
      }
      if (analysis?.valid) {
        onAnalysisValidated?.(analysis);
      }
      if (analysis && !analysis.valid) {
        emit({
          type: 'warning',
          message: `分析结果契约校验未通过：${analysis.issues.map((item) => item.code).join('、')}`,
        });
      }
      return {
        analysis,
        runId: result.runId,
        codeArtifactId: result.codeArtifactId,
        success: result.success,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        stdout: result.stdout,
        stderr: result.stderr,
        inputArtifacts: result.inputArtifacts,
        outputs: result.outputs,
        summary: result.success
          ? `代码执行完成，生成 ${result.outputs.length} 个文件产物`
          : `代码执行失败：${result.stderr || `exit ${result.exitCode}`}`,
      };
    },
  };
}
