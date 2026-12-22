import { handleGenerate } from "../../server/generate.js";

// Ключи читаются только здесь, на сервере Netlify, и не попадают в браузерный bundle.
export default async (req) => handleGenerate(req, process.env);

export const config = {
  path: "/api/generate"
};
