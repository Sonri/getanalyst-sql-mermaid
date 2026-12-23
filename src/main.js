import "./style.css";
import config from "../config.json";
import {
  ArrowUpRight, ChevronDown, CircleHelp, Code2, Copy, Database, ExternalLink,
  ImageOff, LockKeyhole, MessageCircleMore, MessageSquareText, Network,
  ShieldCheck, Sparkles, createIcons
} from "lucide";

function initApp() {
const icons = { ArrowUpRight, ChevronDown, CircleHelp, Code2, Copy, Database, ExternalLink, ImageOff, LockKeyhole, MessageCircleMore, MessageSquareText, Network, ShieldCheck, Sparkles };
const refreshIcons = () => createIcons({ icons, attrs: { "aria-hidden": "true" } });

const $ = (selector) => document.querySelector(selector);
const form = $("#query-form");
const question = $("#question");
const modelSelect = $("#model");
const temperature = $("#temperature");
const submitButton = $("#generate-button");
const results = $("#results");
const emptyState = $("#empty-state");
const loadingState = $("#loading-state");
const errorBox = $("#form-error");
let currentResult = null;
let toastTimer;

function populateModels() {
  const groups = new Map();
  for (const model of config.llm.models) {
    const provider = config.llm.providers[model.provider].label;
    if (!groups.has(provider)) groups.set(provider, document.createElement("optgroup"));
    const option = document.createElement("option");
    option.value = model.id;
    option.textContent = model.label;
    groups.get(provider).append(option);
  }
  for (const [label, group] of groups) {
    group.label = label;
    modelSelect.append(group);
  }
  modelSelect.value = config.llm.defaultModel;
  temperature.value = config.llm.defaultTemperature;
  $("#temperature-value").value = Number(temperature.value).toFixed(1);
}

function setBusy(busy) {
  submitButton.disabled = busy;
  submitButton.querySelector(".button-content > span").textContent = busy ? "Генерирую…" : "Сгенерировать";
  emptyState.hidden = busy || currentResult !== null;
  loadingState.hidden = !busy;
  if (busy) results.hidden = true;
  else if (currentResult) results.hidden = false;
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function makeColumn(column) {
  const item = document.createElement("li");
  const name = document.createElement("span");
  name.className = "column-name";
  name.textContent = column.name;
  name.title = column.description;
  const meta = document.createElement("span");
  meta.className = "column-meta";
  meta.textContent = column.type;
  if (column.key !== "NONE") {
    const key = document.createElement("span");
    key.className = "key-tag";
    key.textContent = ` · ${column.key}`;
    meta.append(key);
  }
  item.append(name, meta);
  return item;
}

function renderSchema(tables) {
  const fragment = document.createDocumentFragment();
  for (const table of tables) {
    const card = document.createElement("article");
    card.className = "schema-table";
    const title = document.createElement("h4");
    title.textContent = table.name;
    const description = document.createElement("p");
    description.textContent = table.description;
    const list = document.createElement("ul");
    for (const column of table.columns) list.append(makeColumn(column));
    card.append(title, description, list);
    fragment.append(card);
  }
  $("#schema-grid").replaceChildren(fragment);
}

function renderResult(data) {
  currentResult = data;
  $("#schema-title").textContent = data.schemaTitle;
  $("#mode-badge").textContent = data.meta.demo ? "Демо без LLM" : data.meta.providerLabel;
  $("#model-meta").textContent = data.meta.modelLabel;
  $("#temperature-meta").textContent = `Температура ${Number(data.meta.temperature).toFixed(1)}`;
  $("#sql-output").textContent = data.sql;
  $("#mermaid-output").textContent = data.diagram.code;
  $("#explanation-output").textContent = data.explanation;
  $("#assumptions-output").textContent = data.assumptions;
  $("#editor-link").href = data.diagram.editorUrl;
  renderSchema(data.tables);

  const image = $("#diagram-image");
  image.hidden = false;
  $("#diagram-fallback").hidden = true;
  $("#local-diagram").replaceChildren();
  image.alt = `ER-диаграмма: ${data.schemaTitle}`;
  image.src = data.diagram.imageUrl;
  results.hidden = false;
  emptyState.hidden = true;
}

async function generate(event) {
  event.preventDefault();
  errorBox.hidden = true;
  if (!question.value.trim()) {
    showError("Введите вопрос к данным.");
    question.focus();
    return;
  }
  setBusy(true);
  try {
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: question.value.trim(),
        model: modelSelect.value,
        temperature: Number(temperature.value)
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Сервер вернул HTTP ${response.status}.`);
    renderResult(data);
  } catch (error) {
    showError(error.message || "Не удалось выполнить генерацию. Проверьте соединение.");
  } finally {
    setBusy(false);
  }
}

async function copyText(kind) {
  const text = kind === "sql" ? currentResult?.sql : currentResult?.diagram.code;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.style.position = "fixed";
    helper.style.opacity = "0";
    document.body.append(helper);
    helper.select();
    document.execCommand("copy");
    helper.remove();
  }
  const toast = $("#toast");
  toast.textContent = kind === "sql" ? "SQL скопирован" : "Mermaid-код скопирован";
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2200);
}

question.addEventListener("input", () => {
  $("#char-count").textContent = `${question.value.length} / ${config.app.questionMaxLength}`;
});
question.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") form.requestSubmit();
});
temperature.addEventListener("input", () => {
  $("#temperature-value").value = Number(temperature.value).toFixed(1);
});
form.addEventListener("submit", generate);

for (const button of document.querySelectorAll(".example")) {
  button.addEventListener("click", () => {
    question.value = button.dataset.query;
    question.dispatchEvent(new Event("input"));
    question.focus();
  });
}
for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", () => copyText(button.dataset.copy));
}

$("#diagram-image").addEventListener("error", async () => {
  $("#diagram-image").hidden = true;
  $("#diagram-fallback").hidden = false;
  if (!currentResult) return;
  try {
    // Тяжёлая библиотека загружается только при сбое внешнего Mermaid Ink.
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "strict", fontFamily: "Onest" });
    const { svg } = await mermaid.render(`local-er-${Date.now()}`, currentResult.diagram.code);
    $("#local-diagram").innerHTML = svg;
  } catch {
    $("#local-diagram").textContent = "Локальный рендер недоступен. Откройте Mermaid-код ниже в редакторе.";
  }
});
$("#diagram-image").addEventListener("load", () => {
  $("#diagram-image").hidden = false;
  $("#diagram-fallback").hidden = true;
});

populateModels();
refreshIcons();
}

// Async-модуль может выполниться в head до разбора body. Ждём только форму,
// а не DOMContentLoaded: последний может быть задержан сторонним HUD хостинга.
function bootstrap() {
  if (document.querySelector("#query-form")) {
    initApp();
    return;
  }
  const observer = new MutationObserver(() => {
    if (!document.querySelector("#query-form")) return;
    observer.disconnect();
    initApp();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

bootstrap();
