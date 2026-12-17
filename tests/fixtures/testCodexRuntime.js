export function installTestCodexRuntime(application) {
  application.codexRuntimePool.forTheme = (modelConfig = {}) => ({
    mode: 'codex',
    provider: 'test-codex',
    model: modelConfig.model ?? 'test-codex',
    capabilities: { toolCalling: true, multiTurn: true, skills: true },
    isAvailable: () => true,
    run: (options) => {
      const factory = application.agent.harnessFactory;
      const resolved = factory?.resolveThemeConfig ? factory.resolveThemeConfig(modelConfig) : modelConfig;
      const harness = factory?.forResolvedConfig
        ? factory.forResolvedConfig(resolved)
        : factory?.forTheme
          ? factory.forTheme(modelConfig)
          : application.harness;
      return harness.run(options);
    },
  });
  return application;
}
