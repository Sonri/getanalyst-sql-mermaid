import config from "../config.json" with { type: "json" };

// Единый источник публичных настроек для браузера, Node.js и тестов.
export const appConfig = config;

export function getModel(modelId) {
  return appConfig.llm.models.find((model) => model.id === modelId);
}
