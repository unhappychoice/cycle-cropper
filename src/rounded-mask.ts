type CornerRadii = [number, number, number, number];

// Match Cropper.js 1.7's radius scaling and cubic curves for identical edge coverage.
export const applyRoundedMask = (
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    borderRadius: string | number,
    scale: number
): void => {
    const [horizontal = "", vertical] = String(borderRadius).trim().split("/");
    const radiiX = parseRadii(horizontal, width, scale);
    const radiiY = parseRadii(vertical || horizontal, height, scale);
    if (Number.isInteger(width) && Number.isInteger(height) && radiiX.every(isZero) && radiiY.every(isZero)) return;

    const [tlX, trX, brX, blX] = radiiX;
    const [tlY, trY, brY, blY] = radiiY;
    const fit = Math.min(
        1,
        width / (tlX + trX || 1),
        width / (blX + brX || 1),
        height / (tlY + blY || 1),
        height / (trY + brY || 1)
    );
    traceRoundedRect(
        context,
        width,
        height,
        [tlX * fit, trX * fit, brX * fit, blX * fit],
        [tlY * fit, trY * fit, brY * fit, blY * fit]
    );
    context.globalCompositeOperation = "destination-in";
    context.fillStyle = "#000";
    context.fill();
};

const isZero = (radius: number): boolean => radius === 0;

const parseRadii = (value: string, size: number, scale: number): CornerRadii => {
    const [topLeft = 0, topRight = topLeft, bottomRight = topLeft, bottomLeft = topRight] = value
        .trim()
        .split(/\s+/)
        .map(part => {
            const radius = Number.parseFloat(part);
            return part.endsWith("%") ? (radius * size) / 100 : (radius || 0) * scale;
        });
    return [topLeft, topRight, bottomRight, bottomLeft];
};

const traceRoundedRect = (
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    [tlX, trX, brX, blX]: CornerRadii,
    [tlY, trY, brY, blY]: CornerRadii
): void => {
    const factor = 0.5522848;
    const rightTop = width - trX;
    const rightBottom = height - brY;
    context.beginPath();
    context.moveTo(tlX, 0);
    context.lineTo(rightTop, 0);
    context.bezierCurveTo(rightTop + trX * factor, 0, width, trY - trY * factor, width, trY);
    context.lineTo(width, rightBottom);
    context.bezierCurveTo(width, rightBottom + brY * factor, width - brX + brX * factor, height, width - brX, height);
    context.lineTo(blX, height);
    context.bezierCurveTo(blX - blX * factor, height, 0, height - blY + blY * factor, 0, height - blY);
    context.lineTo(0, tlY);
    context.bezierCurveTo(0, tlY - tlY * factor, tlX - tlX * factor, 0, tlX, 0);
    context.closePath();
};
