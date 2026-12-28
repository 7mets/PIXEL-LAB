

import base64
import io
import json
import math
import os

import numpy as np
from flask import Flask, jsonify, render_template, request, send_from_directory
from werkzeug.exceptions import HTTPException
from PIL import Image, UnidentifiedImageError

from filters import (
    average_filter,
    laplacian_filter,
    median_filter,
    salt_pepper_noise,
    sobel_filter,
    threshold_binary,
    to_grayscale,
)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 10 * 1024 * 1024
MAX_SIDE = 512
ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png"}
FILTER_LABELS = {
    "grayscale": "تحويل إلى التدرج الرمادي",
    "average": "مرشح المتوسط",
    "median": "مرشح الوسيط",
    "sobel": "مرشح سوبل",
    "laplacian": "مرشح لابلاسيان",
}
FILTERS = {
    "average": average_filter,
    "median": median_filter,
    "sobel": sobel_filter,
    "laplacian": laplacian_filter,
}


class RequestProblem(ValueError):
    """A client error with an Arabic message safe to return to the caller."""


def _load_upload(file_storage):
    """Validate and decode an upload, resizing only the working copy if needed."""
    if file_storage is None or not file_storage.filename:
        raise RequestProblem("يرجى إرفاق صورة بصيغة JPG أو PNG.")
    extension = os.path.splitext(file_storage.filename)[1].lower()
    if extension not in ALLOWED_EXTENSIONS:
        raise RequestProblem("امتداد الصورة غير مدعوم؛ استخدم JPG أو PNG.")

    try:
        file_storage.stream.seek(0)
        with Image.open(file_storage.stream) as probe:
            image_format = probe.format
            probe.verify()
        if image_format not in {"JPEG", "PNG"}:
            raise RequestProblem("محتوى الملف ليس صورة JPG أو PNG صحيحة.")
        file_storage.stream.seek(0)
        with Image.open(file_storage.stream) as source:
            source.load()
            # صور L تبقى ثنائية الأبعاد؛ بقية الأنماط (ومنها RGBA) توحّد إلى RGB.
            image = source.convert("L") if source.mode in {"1", "L", "I", "I;16", "F"} else source.convert("RGB")
    except RequestProblem:
        raise
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise RequestProblem("تعذر قراءة الصورة؛ تحقق من سلامة الملف وصيغته.") from None

    width, height = image.size
    if width < 1 or height < 1:
        raise RequestProblem("أبعاد الصورة غير صالحة.")
    longest = max(width, height)
    if longest > MAX_SIDE:
        scale = MAX_SIDE / longest
        new_size = (max(1, round(width * scale)), max(1, round(height * scale)))
        image = image.resize(new_size, Image.Resampling.LANCZOS)
    return np.asarray(image, dtype=np.uint8).copy()


def _png_data_uri(array):
    """Encode a gray or RGB uint8 array as a PNG data URI."""
    if array.ndim == 2:
        image = Image.fromarray(array.astype(np.uint8), mode="L")
    else:
        image = Image.fromarray(array.astype(np.uint8), mode="RGB")
    output = io.BytesIO()
    image.save(output, format="PNG")
    encoded = base64.b64encode(output.getvalue()).decode("ascii")
    return "data:image/png;base64," + encoded


def _blend(current, filtered, strength):
    """Blend a filter result with the previous pipeline image by percentage."""
    if strength == 0:
        return current.copy()
    if strength == 100:
        return filtered.copy()

    original = current
    result = filtered
    # A grayscale filter may change channel count. Replicate gray for RGB blending,
    # preserving the original color contribution until the filter is fully applied.
    if original.ndim != result.ndim:
        if original.ndim == 3 and result.ndim == 2:
            result = np.repeat(result[:, :, None], 3, axis=2)
        elif original.ndim == 2 and result.ndim == 3:
            original = np.repeat(original[:, :, None], 3, axis=2)
    alpha = strength / 100.0
    mixed = original.astype(np.float64) * (1.0 - alpha) + result.astype(np.float64) * alpha
    return np.clip(np.rint(mixed), 0, 255).astype(np.uint8)


def _number(value, name, minimum, maximum, integer=False):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise RequestProblem(f"قيمة {name} يجب أن تكون رقماً صالحاً.")
    if not math.isfinite(value) or value < minimum or value > maximum:
        raise RequestProblem(f"قيمة {name} يجب أن تكون بين {minimum} و{maximum}.")
    if integer and int(value) != value:
        raise RequestProblem(f"قيمة {name} يجب أن تكون عدداً صحيحاً.")
    return int(value) if integer else value


def _parse_steps(raw_steps):
    try:
        steps = json.loads(raw_steps)
    except (TypeError, json.JSONDecodeError):
        raise RequestProblem("قائمة العمليات يجب أن تكون مصفوفة JSON صحيحة.") from None
    if not isinstance(steps, list):
        raise RequestProblem("قائمة العمليات يجب أن تكون مصفوفة JSON.")
    if len(steps) > 5:
        raise RequestProblem("الحد الأقصى هو خمس عمليات في المسار الواحد.")

    normalized = []
    for index, step in enumerate(steps, start=1):
        if not isinstance(step, dict):
            raise RequestProblem(f"العملية رقم {index} غير صالحة.")
        filter_name = step.get("filter")
        # الواجهة تعرض الاسم المختصر Gray؛ نوحّده هنا مع اسم الخوارزمية.
        if filter_name == "gray":
            filter_name = "grayscale"
        if not isinstance(filter_name, str) or filter_name not in FILTER_LABELS:
            raise RequestProblem(f"نوع العملية رقم {index} غير مدعوم.")
        strength = _number(step.get("strength", 100), "قوة التأثير", 0, 100)
        mode = step.get("mode", "gray")
        if not isinstance(mode, str) or mode not in {"gray", "binary"}:
            raise RequestProblem("نمط التدرج يجب أن يكون gray أو binary.")
        threshold = _number(step.get("threshold", 127), "العتبة", 0, 255, integer=True)
        kernel_size = step.get("kernel_size", 3)
        if filter_name in {"average", "median"}:
            if isinstance(kernel_size, bool) or not isinstance(kernel_size, int) or kernel_size not in {3, 5, 7}:
                raise RequestProblem("حجم النافذة للمرشحين يجب أن يكون 3 أو 5 أو 7.")
        normalized.append({
            "filter": filter_name,
            "strength": strength,
            "mode": mode,
            "threshold": threshold,
            "kernel_size": kernel_size,
        })
    return normalized


def _process_steps(image, steps):
    current = image
    for step in steps:
        name = step["filter"]
        if name == "grayscale":
            filtered = to_grayscale(current)
            if step["mode"] == "binary":
                filtered = threshold_binary(filtered, step["threshold"])
        elif name in {"average", "median"}:
            filtered = FILTERS[name](current, step["kernel_size"])
        else:
            filtered = FILTERS[name](current)
        current = _blend(current, filtered, step["strength"])
    return current


def _error(message, status):
    return jsonify({"error": message}), status


@app.errorhandler(RequestProblem)
def handle_request_problem(error):
    return _error(str(error), 400)


@app.errorhandler(HTTPException)
def handle_http_exception(error):
    messages = {
        404: "المسار المطلوب غير موجود.",
        405: "طريقة الطلب غير مسموح بها.",
        413: "حجم الطلب أكبر من الحد المسموح (10 ميغابايت).",
    }
    return _error(messages.get(error.code, "تعذر معالجة الطلب."), error.code or 400)


@app.errorhandler(Exception)
def handle_unexpected_exception(_error):
    # لا نعيد تفاصيل الاستثناء أو أثر المكدس للعميل.
    app.logger.exception("Unhandled request error")
    return _error("حدث خطأ داخلي أثناء معالجة الطلب.", 500)


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/manus-routes.json")
def manus_routes():
    return send_from_directory(app.static_folder, "manus-routes.json", mimetype="application/json")


@app.get("/api/health")
def health():
    return jsonify({"status": "ok"})


@app.post("/api/process")
def process_image():
    uploaded = request.files.get("image")
    image = _load_upload(uploaded)
    steps = _parse_steps(request.form.get("steps", "[]"))
    result = _process_steps(image, steps)
    height, width = result.shape[:2]
    response_steps = [
        {
            "filter": step["filter"],
            "strength": step["strength"],
            "label": FILTER_LABELS[step["filter"]],
        }
        for step in steps
    ]
    return jsonify({
        "result": _png_data_uri(result),
        "width": width,
        "height": height,
        "steps": response_steps,
    })


@app.post("/api/noise")
def add_noise():
    image = _load_upload(request.files.get("image"))
    raw_amount = request.form.get("amount")
    try:
        amount = int(raw_amount)
    except (TypeError, ValueError):
        raise RequestProblem("نسبة الضوضاء مطلوبة كعدد صحيح بين 1 و25.") from None
    if not 1 <= amount <= 25:
        raise RequestProblem("نسبة الضوضاء يجب أن تكون بين 1 و25 بالمئة.")
    result = salt_pepper_noise(image, amount)
    height, width = result.shape[:2]
    return jsonify({
        "image_data": _png_data_uri(result),
        "width": width,
        "height": height,
        "noise_percent": amount,
    })


if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=int(os.environ.get("PORT", "5173")),
        debug=False,
        use_reloader=False,
    )
