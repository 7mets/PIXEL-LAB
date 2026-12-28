"""Digital image processing filters used by the web dashboard.

This module matches the filter code in DIP_Colab.ipynb.
"""

import numpy as np


# Core filters from the course revision:
# Average (3x3), Median (3x3), Sobel, Laplacian, and Prewitt.
# The small helper functions below keep the existing notebook controls working.


def _as_image(image):
    """Return the image as an 8-bit grayscale or RGB NumPy array."""
    array = np.asarray(image)
    if array.ndim not in (2, 3) or (array.ndim == 3 and array.shape[2] != 3):
        raise ValueError("Image must be grayscale or RGB with three channels.")
    if array.shape[0] == 0 or array.shape[1] == 0:
        raise ValueError("Image is empty.")
    return np.clip(array, 0, 255).astype(np.uint8, copy=False)


def to_grayscale(image):
    """Convert RGB to grayscale: 0.299R + 0.587G + 0.114B."""
    array = _as_image(image)
    if array.ndim == 2:
        return array.copy()

    rgb = array.astype(np.float64)
    gray = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    return np.clip(np.rint(gray), 0, 255).astype(np.uint8)


def threshold_binary(image, threshold=127):
    """Make pixels above the threshold white and the rest black."""
    gray = _as_image(image)
    if gray.ndim != 2:
        raise ValueError("Convert the image to grayscale before applying the threshold.")
    if not 0 <= int(threshold) <= 255:
        raise ValueError("Threshold must be between 0 and 255.")
    return np.where(gray > threshold, 255, 0).astype(np.uint8)


def average_filter(image, kernel_size=3):
    """Average filter: replace each pixel with the mean of its neighborhood.

    The course revision uses a 3x3 window, so every weight is 1/9.
    """
    array = _as_image(image)
    if kernel_size not in (3, 5, 7):
        raise ValueError("Kernel size must be 3, 5, or 7.")

    radius = kernel_size // 2
    if array.ndim == 2:
        padded = np.pad(array, radius, mode="edge")
        result = np.empty_like(array)
        for row in range(array.shape[0]):
            for col in range(array.shape[1]):
                window = padded[row:row + kernel_size, col:col + kernel_size]
                result[row, col] = np.rint(np.mean(window))
    else:
        padded = np.pad(array, ((radius, radius), (radius, radius), (0, 0)), mode="edge")
        result = np.empty_like(array)
        for row in range(array.shape[0]):
            for col in range(array.shape[1]):
                window = padded[row:row + kernel_size, col:col + kernel_size, :]
                result[row, col, :] = np.rint(np.mean(window, axis=(0, 1)))
    return result


def median_filter(image, kernel_size=3):
    """Median filter: sort the neighborhood values and take the middle value.

    The course revision uses a 3x3 window. For RGB images, each color
    channel is processed separately. This removes salt-and-pepper noise
    while keeping edges sharper than the average filter.
    """
    array = _as_image(image)
    if kernel_size not in (3, 5, 7):
        raise ValueError("Kernel size must be 3, 5, or 7.")

    radius = kernel_size // 2
    if array.ndim == 2:
        padded = np.pad(array, radius, mode="edge")
        result = np.empty_like(array)
        for row in range(array.shape[0]):
            for col in range(array.shape[1]):
                window = padded[row:row + kernel_size, col:col + kernel_size]
                result[row, col] = np.rint(np.median(window))
    else:
        padded = np.pad(array, ((radius, radius), (radius, radius), (0, 0)), mode="edge")
        result = np.empty_like(array)
        for row in range(array.shape[0]):
            for col in range(array.shape[1]):
                window = padded[row:row + kernel_size, col:col + kernel_size, :]
                result[row, col, :] = np.rint(np.median(window, axis=(0, 1)))
    return result


def _edge_magnitude(image, kernel_x, kernel_y):
    """Apply two 3x3 edge kernels and return sqrt(Gx^2 + Gy^2)."""
    gray = to_grayscale(image).astype(np.float64)
    padded = np.pad(gray, 1, mode="edge")
    result = np.empty(gray.shape, dtype=np.float64)

    for row in range(gray.shape[0]):
        for col in range(gray.shape[1]):
            window = padded[row:row + 3, col:col + 3]
            gx = np.sum(window * kernel_x)
            gy = np.sum(window * kernel_y)
            result[row, col] = np.sqrt(gx * gx + gy * gy)
    return np.clip(np.rint(result), 0, 255).astype(np.uint8)


def sobel_filter(image):
    """Sobel filter: Gx finds vertical edges and Gy finds horizontal edges."""
    kernel_x = np.array([[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]], dtype=np.float64)
    kernel_y = np.array([[-1, -2, -1], [0, 0, 0], [1, 2, 1]], dtype=np.float64)
    return _edge_magnitude(image, kernel_x, kernel_y)


def prewitt_filter(image):
    """Prewitt filter: like Sobel, but all edge weights are equal."""
    kernel_x = np.array([[-1, 0, 1], [-1, 0, 1], [-1, 0, 1]], dtype=np.float64)
    kernel_y = np.array([[-1, -1, -1], [0, 0, 0], [1, 1, 1]], dtype=np.float64)
    return _edge_magnitude(image, kernel_x, kernel_y)


def laplacian_filter(image):
    """Laplacian filter: center weight 4 and four direct neighbors -1.

    The absolute value keeps both positive and negative edges bright.
    """
    gray = to_grayscale(image).astype(np.float64)
    padded = np.pad(gray, 1, mode="edge")
    kernel = np.array([[0, -1, 0], [-1, 4, -1], [0, -1, 0]], dtype=np.float64)
    result = np.empty(gray.shape, dtype=np.float64)

    for row in range(gray.shape[0]):
        for col in range(gray.shape[1]):
            window = padded[row:row + 3, col:col + 3]
            result[row, col] = abs(np.sum(window * kernel))
    return np.clip(np.rint(result), 0, 255).astype(np.uint8)


def salt_pepper_noise(image, amount_percent, seed=None):
    """Replace a percentage of pixels with white salt or black pepper."""
    array = _as_image(image)
    if not 1 <= int(amount_percent) <= 25:
        raise ValueError("Noise amount must be between 1 and 25 percent.")

    result = array.copy()
    pixel_count = array.shape[0] * array.shape[1]
    noisy_count = max(1, int(round(pixel_count * int(amount_percent) / 100.0)))
    rng = np.random.default_rng(seed)
    indices = rng.choice(pixel_count, size=min(noisy_count, pixel_count), replace=False)
    salt_count = (len(indices) + 1) // 2
    flat = result.reshape((pixel_count,) + result.shape[2:])
    flat[indices[:salt_count]] = 255
    flat[indices[salt_count:]] = 0
    return result
