import { appConfig, getModel } from "../shared/config.js";
import { generationJsonSchema, questionMessage, repairMessage, systemPrompt } from "../shared/prompts.js";
import { extractJson, GenerationError, UserInputError, validateGeneration, validateRequest } from "../shared/validation.js";
import { buildMermaidEr, mermaidUrls } from "../shared/mermaid.js";
import { demoResult } from "./demo.js";

const responseHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: responseHeaders });
}

function providerCredentials(model, env) {
  if (model.provider === "openai") {
    if (!env.OPENAI_API_KEY) {
      const error = new Error("На сервере не настроен OPENAI_API_KEY. Добавьте секрет и повторите запрос.");
      error.status = 503;
      throw error;
    }
    return { authorization: `Bearer ${env.OPENAI_API_KEY}`, apiModel: model.id, extraHeaders: {} };
  }
  if (!env.YANDEX_API_KEY || !env.YANDEX_FOLDER_ID) {
    const error = new Error("Для YandexGPT на сервере нужны YANDEX_API_KEY и YANDEX_FOLDER_ID.");
    error.status = 503;
    throw error;
  }
  return {
    authorization: `Api-Key ${env.YANDEX_API_KEY}`,
    apiModel: `gpt://${env.YANDEX_FOLDER_ID}/${model.id}`,
    extraHeaders: { "OpenAI-Project": env.YANDEX_FOLDER_ID }
  };
}

function safeProviderMessage(data, env) {
  let message = typeof data?.error?.message === "string" ? data.error.message : "";
  message = message.replace(/[\r\n]+/g, " ").slice(0, 400);
  for (const name of ["OPENAI_API_KEY", "YANDEX_API_KEY", "YANDEX_FOLDER_ID"]) {
    if (env[name]) message = message.replaceAll(env[name], "[скрыто]");
  }
  return message;
}

async function callLlm(messages, model, temperature, env) {
  const credentials = providerCredentials(model, env);
  const provider = appConfig.llm.providers[model.provider];
  const payload = {
    model: credentials.apiModel,
    messages,
    temperature,
    max_tokens: appConfig.llm.maxTokens
  };
  if (model.structuredOutputs) {
    payload.response_format = {
      type: "json_schema",
      json_schema: { name: "database_sql_answer", strict: true, schema: generationJsonSchema }
    };
  } else {
    payload.response_format = { type: "json_object" };
  }

  let response;
  try {
    response = await fetch(provider.baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: credentials.authorization,
        ...credentials.extraHeaders
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(appConfig.llm.timeoutSeconds * 1000)
    });
  } catch (error) {
    const timedOut = error?.name === "TimeoutError";
    throw new GenerationError(timedOut ? "LLM не ответила вовремя. Повторите запрос." : "Не удалось подключиться к LLM API.");
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = safeProviderMessage(data, env);
    const suffix = details ? ` Ответ API: ${details}` : "";
    if (response.status === 401 || response.status === 403) {
      throw new GenerationError(`Провайдер отклонил доступ. Проверьте ключ, права и идентификатор каталога.${suffix}`);
    }
    if (response.status === 429) throw new GenerationError(`Превышена квота или лимит запросов LLM.${suffix}`);
    throw new GenerationError(`LLM API вернул HTTP ${response.status}.${suffix}`);
  }

  const message = data?.choices?.[0]?.message;
  if (message?.refusal) throw new GenerationError("Модель отказалась выполнить запрос.");
  const content = Array.isArray(message?.content)
    ? message.content.map((part) => part?.text || "").join("")
    : message?.content;
  if (!content) throw new GenerationError("LLM вернула ответ в неожиданном формате.");
  return content;
}

function successPayload(result, request, model, demo = false) {
  const code = buildMermaidEr(result);
  return {
    schemaTitle: result.schemaTitle,
    tables: result.tables,
    relationships: result.relationships,
    sql: result.sql,
    explanation: result.explanation,
    assumptions: result.assumptions,
    diagram: { code, ...mermaidUrls(code) },
    meta: {
      model: model.id,
      modelLabel: model.label,
      providerLabel: appConfig.llm.providers[model.provider].label,
      temperature: request.temperature,
      demo
    }
  };
}

async function generateWithLlm(request, model, env) {
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: questionMessage(request.question) }
  ];
  let lastError;

  // Одна основная попытка и один адресный ремонт невалидного JSON/схемы/SQL.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await callLlm(messages, model, request.temperature, env);
    try {
      return validateGeneration(extractJson(raw));
    } catch (error) {
      if (error instanceof UserInputError) throw error;
      lastError = error;
      if (attempt === 0) {
        messages.push(
          { role: "assistant", content: raw.slice(0, 24000) },
          { role: "user", content: repairMessage(raw.slice(0, 24000), [error.message]) }
        );
      }
    }
  }
  throw new GenerationError(`Модель дважды вернула результат с ошибкой. ${lastError?.message || "Повторите запрос."}`);
}

export async function handleGenerate(req, env = process.env) {
  if (req.method !== "POST") return jsonResponse({ error: "Используйте метод POST." }, 405);
  try {
    const body = await req.json().catch(() => {
      throw new UserInputError("Тело запроса должно содержать корректный JSON.");
    });
    const request = validateRequest(body);
    const model = getModel(request.model);
    const demo = env.DEMO_MODE === "true";
    const result = demo ? validateGeneration(demoResult) : await generateWithLlm(request, model, env);
    return jsonResponse(successPayload(result, request, model, demo));
  } catch (error) {
    const expected = error instanceof UserInputError || error instanceof GenerationError || Number.isInteger(error.status);
    const status = expected ? error.status || 502 : 500;
    const message = expected ? error.message : "Непредвиденная ошибка сервера. Повторите запрос позже.";
    if (!expected) console.error("Generation failed:", error?.message);
    return jsonResponse({ error: message }, status);
  }
}
