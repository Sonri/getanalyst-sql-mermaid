import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const indexUrl = new URL("../dist/index.html", import.meta.url);
const distRoot = fileURLToPath(new URL("../dist/", import.meta.url));
let html = await readFile(indexUrl, "utf8");

const scriptTag = html.match(/<script\s+async\s+type="module"\s+crossorigin\s+src="([^"]+)"><\/script>/);
const styleTag = html.match(/<link\s+rel="stylesheet"\s+crossorigin\s+href="([^"]+)">/);
if (!scriptTag || !styleTag) {
  throw new Error("Не найдены стартовые JS/CSS Vite; формат index.html изменился.");
}

async function readAsset(publicPath) {
  if (!publicPath.startsWith("/assets/") || publicPath.includes("..")) {
    throw new Error(`Небезопасный путь ресурса: ${publicPath}`);
  }
  return readFile(`${distRoot}${publicPath.slice(1)}`, "utf8");
}

// Inline-модуль разрешает URL от документа, поэтому lazy chunks явно возвращаем в /assets/.
const entryJs = (await readAsset(scriptTag[1]))
  .replace(/import\((['"`])\.\//g, "import($1/assets/")
  .replace(/<\/script/gi, "<\\/script");
const entryCss = (await readAsset(styleTag[1])).replace(/<\/style/gi, "<\\/style");

html = html
  .replace(scriptTag[0], `<script async type="module">\n${entryJs}\n</script>`)
  .replace(styleTag[0], `<style>\n${entryCss}\n</style>`);

await writeFile(indexUrl, html);
console.log(`Стартовые JS и CSS встроены в index.html (${Buffer.byteLength(html)} байт).`);
