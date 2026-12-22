"""Flask-прототип: python app.py, затем http://127.0.0.1:5000."""

import os
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request

from core import CONFIG, GenerationError, UserInputError, generate

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")
app = Flask(__name__)


@app.get("/")
def index():
    return render_template("index.html", config=CONFIG)


@app.post("/api/generate")
def generate_api():
    data = request.get_json(silent=True) or {}
    try:
        result = generate(
            question=str(data.get("question", "")),
            model_id=str(data.get("model", "")),
            temperature=float(data.get("temperature", 0.1)),
        )
        return jsonify(result)
    except (UserInputError, GenerationError) as error:
        status = 422 if isinstance(error, UserInputError) else 502
        return jsonify({"error": str(error)}), status
    except (TypeError, ValueError):
        return jsonify({"error": "Некорректные параметры запроса."}), 400


if __name__ == "__main__":
    # debug=False не выводит интерактивный отладчик и не раскрывает секреты.
    app.run(host="127.0.0.1", port=int(os.getenv("PORT", "5000")), debug=False)
