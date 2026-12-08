"""Imagem sintética para os testes de avatar, sem rede nem arquivo fixo."""

from __future__ import annotations

from io import BytesIO

from PIL import Image


def image_bytes(
    *,
    image_format: str = "PNG",
    size: tuple[int, int] = (900, 600),
    exif: Image.Exif | None = None,
) -> bytes:
    output = BytesIO()
    image = Image.new("RGB", size, (20, 120, 200))
    if exif is None:
        image.save(output, format=image_format)
    else:
        image.save(output, format=image_format, exif=exif)
    return output.getvalue()
