// @flow
import * as React from 'react';
import {
  type SpriteMakerPart,
  type SpriteMakerLayer,
  loadImage,
} from './SpriteMakerTypes';

export type SpriteMakerTool =
  | 'pencil'
  | 'eraser'
  | 'fill'
  | 'blur'
  | 'picker'
  | 'select';

type Props = {|
  part: SpriteMakerPart,
  layer: SpriteMakerLayer,
  tool: SpriteMakerTool,
  color: string,
  brushSize: number,
  brushOpacity: number,
  zoom: number,
  onLayerImageChanged: (image: string) => void,
  onColorPicked: (color: string) => void,
  onInteractionStart: () => void,
|};

type Selection = {| x: number, y: number, width: number, height: number |};

const getCanvasContext = (
  canvas: HTMLCanvasElement
): CanvasRenderingContext2D => {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('A drawing context is required.');
  return context;
};

const parseColor = (
  color: string
): {| r: number, g: number, b: number, a: number |} => {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return { r: 0, g: 0, b: 0, a: 255 };
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const data = context.getImageData(0, 0, 1, 1).data;
  return { r: data[0], g: data[1], b: data[2], a: data[3] };
};

const colorToCss = (
  r: number,
  g: number,
  b: number,
  a: number = 255
): string => {
  if (a >= 255) {
    return (
      '#' + [r, g, b].map(value => value.toString(16).padStart(2, '0')).join('')
    );
  }
  return `rgba(${r},${g},${b},${a / 255})`;
};

const floodFill = (
  context: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  color: string,
  opacity: number = 1
) => {
  const { width, height } = context.canvas;
  const imageData = context.getImageData(0, 0, width, height);
  const data = imageData.data;
  const targetIndex = (startY * width + startX) * 4;
  const target = [
    data[targetIndex],
    data[targetIndex + 1],
    data[targetIndex + 2],
    data[targetIndex + 3],
  ];
  const replacement = parseColor(color);
  const replacementAlpha = Math.round(
    replacement.a * Math.min(1, Math.max(0, opacity))
  );
  if (
    target[0] === replacement.r &&
    target[1] === replacement.g &&
    target[2] === replacement.b &&
    target[3] === replacementAlpha
  ) {
    return;
  }

  const matches = (index: number): boolean =>
    Math.abs(data[index] - target[0]) < 24 &&
    Math.abs(data[index + 1] - target[1]) < 24 &&
    Math.abs(data[index + 2] - target[2]) < 24 &&
    Math.abs(data[index + 3] - target[3]) < 24;

  const stack = [[startX, startY]];
  const visited = new Uint8Array(width * height);
  while (stack.length) {
    const [x, y] = stack.pop();
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const pixel = y * width + x;
    if (visited[pixel]) continue;
    visited[pixel] = 1;
    const index = pixel * 4;
    if (!matches(index)) continue;
    data[index] = replacement.r;
    data[index + 1] = replacement.g;
    data[index + 2] = replacement.b;
    data[index + 3] = replacementAlpha;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  context.putImageData(imageData, 0, 0);
};

/**
 * Blur the pixels around a point, inside the brush circle. A temporary canvas
 * holds the blurred copy so the source bitmap is not blurred twice in a row.
 */
const blurAt = (
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
  brushSize: number
) => {
  const diameter = Math.max(8, Math.round(brushSize * 2));
  const radius = Math.max(2, brushSize / 2);
  const temporaryCanvas = document.createElement('canvas');
  temporaryCanvas.width = diameter;
  temporaryCanvas.height = diameter;
  const temporaryContext = temporaryCanvas.getContext('2d');
  if (!temporaryContext) return;
  temporaryContext.filter = `blur(${Math.max(1, brushSize / 4)}px)`;
  temporaryContext.drawImage(
    canvas,
    x - diameter / 2,
    y - diameter / 2,
    diameter,
    diameter,
    0,
    0,
    diameter,
    diameter
  );
  context.save();
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.clip();
  context.drawImage(temporaryCanvas, x - diameter / 2, y - diameter / 2);
  context.restore();
};

/**
 * The drawing workspace of the sprite maker: the bitmap of one layer of a
 * part, with the drawing tools applied on it.
 */
export const SpriteMakerDrawingCanvas = ({
  part,
  layer,
  tool,
  color,
  brushSize,
  brushOpacity,
  zoom,
  onLayerImageChanged,
  onColorPicked,
  onInteractionStart,
}: Props): React.Node => {
  const paintCanvasRef = React.useRef<?HTMLCanvasElement>(null);
  const overlayCanvasRef = React.useRef<?HTMLCanvasElement>(null);
  const loadedImageRef = React.useRef<?string>(null);
  const lastPointRef = React.useRef<?{ x: number, y: number }>(null);
  const selectionStartRef = React.useRef<?{ x: number, y: number }>(null);
  const [selection, setSelection] = React.useState<?Selection>(null);
  const dragSelectionRef = React.useRef<?{|
    imageData: ImageData,
    start: { x: number, y: number },
    origin: { x: number, y: number },
  |}>(null);

  const getCoordinates = (
    event: SyntheticPointerEvent<HTMLDivElement>
  ): { x: number, y: number } | null => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: Math.floor(((event.clientX - rect.left) / rect.width) * canvas.width),
      y: Math.floor(((event.clientY - rect.top) / rect.height) * canvas.height),
    };
  };

  // Load the bitmap of the layer, unless it's the one that was just edited.
  React.useEffect(
    () => {
      const canvas = paintCanvasRef.current;
      if (!canvas) return;
      canvas.width = Math.max(1, Math.round(part.width));
      canvas.height = Math.max(1, Math.round(part.height));
      const context = getCanvasContext(canvas);
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (!layer.image) {
        loadedImageRef.current = '';
        return;
      }
      if (loadedImageRef.current === layer.image) return;
      let cancelled = false;
      loadImage(layer.image)
        .then(image => {
          if (cancelled) return;
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          loadedImageRef.current = layer.image;
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    },
    [part.width, part.height, layer.image]
  );

  const drawSelection = React.useCallback(
    (nextSelection: ?Selection) => {
      const overlay = overlayCanvasRef.current;
      if (!overlay) return;
      overlay.width = Math.max(1, Math.round(part.width));
      overlay.height = Math.max(1, Math.round(part.height));
      const context = getCanvasContext(overlay);
      context.clearRect(0, 0, overlay.width, overlay.height);
      if (!nextSelection || !nextSelection.width || !nextSelection.height)
        return;
      context.save();
      context.strokeStyle = '#3fb6ff';
      context.lineWidth = 1 / Math.max(0.25, zoom);
      context.setLineDash([4 / Math.max(0.25, zoom), 4 / Math.max(0.25, zoom)]);
      context.strokeRect(
        nextSelection.x,
        nextSelection.y,
        nextSelection.width,
        nextSelection.height
      );
      context.restore();
    },
    [part.width, part.height, zoom]
  );

  const commit = () => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    const image = canvas.toDataURL('image/png');
    loadedImageRef.current = image;
    onLayerImageChanged(image);
  };

  const onPointerDown = (event: SyntheticPointerEvent<HTMLDivElement>) => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    const point = getCoordinates(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    onInteractionStart();
    // Make sure a stroke is committed even if the pointer is released outside
    // of the canvas (common on touch screens).
    const handleWindowPointerUp = () => {
      onPointerUp();
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    const context = getCanvasContext(canvas);

    if (tool === 'picker') {
      const data = context.getImageData(point.x, point.y, 1, 1).data;
      onColorPicked(colorToCss(data[0], data[1], data[2], data[3]));
      return;
    }

    if (tool === 'fill') {
      floodFill(context, point.x, point.y, color, brushOpacity);
      commit();
      return;
    }

    if (tool === 'blur') {
      blurAt(context, canvas, point.x, point.y, brushSize);
      lastPointRef.current = point;
      return;
    }

    if (tool === 'select') {
      if (
        selection &&
        point.x >= selection.x &&
        point.x <= selection.x + selection.width &&
        point.y >= selection.y &&
        point.y <= selection.y + selection.height
      ) {
        // Move the content of the current selection.
        const imageData = context.getImageData(
          selection.x,
          selection.y,
          selection.width,
          selection.height
        );
        context.clearRect(
          selection.x,
          selection.y,
          selection.width,
          selection.height
        );
        dragSelectionRef.current = {
          imageData,
          start: point,
          origin: { x: selection.x, y: selection.y },
        };
        return;
      }
      selectionStartRef.current = point;
      setSelection(null);
      drawSelection(null);
      return;
    }

    // Pencil and eraser.
    lastPointRef.current = point;
    const isEraser = tool === 'eraser';
    context.globalAlpha = Math.min(1, Math.max(0, brushOpacity));
    context.globalCompositeOperation = isEraser
      ? 'destination-out'
      : 'source-over';
    context.fillStyle = isEraser ? 'rgba(0,0,0,1)' : color;
    const size = Math.max(1, brushSize);
    context.beginPath();
    context.arc(point.x, point.y, size / 2, 0, Math.PI * 2);
    context.fill();
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
  };

  const onPointerMove = (event: SyntheticPointerEvent<HTMLDivElement>) => {
    const point = getCoordinates(event);
    if (!point) return;

    if (dragSelectionRef.current) {
      const drag = dragSelectionRef.current;
      setSelection({
        x: drag.origin.x + (point.x - drag.start.x),
        y: drag.origin.y + (point.y - drag.start.y),
        width: drag.imageData.width,
        height: drag.imageData.height,
      });
      drawSelection({
        x: drag.origin.x + (point.x - drag.start.x),
        y: drag.origin.y + (point.y - drag.start.y),
        width: drag.imageData.width,
        height: drag.imageData.height,
      });
      return;
    }

    if (selectionStartRef.current) {
      const start = selectionStartRef.current;
      const nextSelection = {
        x: Math.min(start.x, point.x),
        y: Math.min(start.y, point.y),
        width: Math.abs(point.x - start.x),
        height: Math.abs(point.y - start.y),
      };
      setSelection(nextSelection);
      drawSelection(nextSelection);
      return;
    }

    if (tool === 'select' || tool === 'fill' || tool === 'picker') return;
    const canvas = paintCanvasRef.current;
    const lastPoint = lastPointRef.current;
    if (!canvas || !lastPoint) return;
    const context = getCanvasContext(canvas);
    if (tool === 'blur') {
      blurAt(context, canvas, point.x, point.y, brushSize);
      lastPointRef.current = point;
      return;
    }
    const isEraser = tool === 'eraser';
    context.globalAlpha = Math.min(1, Math.max(0, brushOpacity));
    context.globalCompositeOperation = isEraser
      ? 'destination-out'
      : 'source-over';
    context.strokeStyle = isEraser ? 'rgba(0,0,0,1)' : color;
    context.fillStyle = isEraser ? 'rgba(0,0,0,1)' : color;
    context.lineWidth = Math.max(1, brushSize);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(lastPoint.x, lastPoint.y);
    context.lineTo(point.x, point.y);
    context.stroke();
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
    lastPointRef.current = point;
  };

  const onPointerUp = () => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    // Guard against a second call (the div and the window both fire).
    if (
      !dragSelectionRef.current &&
      !selectionStartRef.current &&
      !lastPointRef.current &&
      tool !== 'blur'
    ) {
      return;
    }
    if (dragSelectionRef.current) {
      const drag = dragSelectionRef.current;
      const currentSelection = selection;
      const context = getCanvasContext(canvas);
      if (currentSelection) {
        context.putImageData(
          drag.imageData,
          currentSelection.x,
          currentSelection.y
        );
      }
      dragSelectionRef.current = null;
      commit();
      return;
    }
    if (selectionStartRef.current) {
      selectionStartRef.current = null;
      return;
    }
    if (tool === 'pencil' || tool === 'eraser' || tool === 'blur') {
      if (!lastPointRef.current) return;
      lastPointRef.current = null;
      commit();
    }
  };

  const deleteSelectionContent = React.useCallback(
    () => {
      const canvas = paintCanvasRef.current;
      if (!canvas || !selection) return;
      onInteractionStart();
      const context = getCanvasContext(canvas);
      context.clearRect(
        selection.x,
        selection.y,
        selection.width,
        selection.height
      );
      commit();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selection, part.id, layer.id]
  );

  React.useEffect(
    () => {
      if (tool !== 'select') {
        setSelection(null);
        drawSelection(null);
      }
    },
    // Only react to a tool change: the selection is cleared when leaving the
    // selection tool.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tool]
  );

  // Keep the overlay in sync when the part is resized.
  React.useEffect(
    () => {
      drawSelection(selection);
    },
    [drawSelection, selection]
  );

  return (
    <div>
      <div
        style={{
          position: 'relative',
          display: 'inline-block',
          touchAction: 'none',
          cursor: tool === 'picker' ? 'crosshair' : 'default',
          boxShadow: '0 2px 12px rgba(0,0,0,0.35)',
          background:
            'repeating-conic-gradient(#2b2f36 0% 25%, #353a43 0% 50%) 50% / 16px 16px',
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <canvas
          ref={paintCanvasRef}
          style={{
            display: 'block',
            width: part.width * zoom,
            height: part.height * zoom,
            imageRendering: zoom >= 2 ? 'pixelated' : 'auto',
          }}
        />
        <canvas
          ref={overlayCanvasRef}
          style={{
            display: 'block',
            position: 'absolute',
            top: 0,
            left: 0,
            width: part.width * zoom,
            height: part.height * zoom,
            pointerEvents: 'none',
          }}
        />
      </div>
      {tool === 'select' && (
        <div style={{ marginTop: 6 }}>
          <button
            type="button"
            disabled={!selection}
            onClick={deleteSelectionContent}
            style={{
              background: '#3a3f47',
              color: '#fff',
              border: '1px solid #555b64',
              borderRadius: 6,
              padding: '6px 10px',
              fontSize: 12,
              opacity: selection ? 1 : 0.5,
            }}
          >
            Delete selection
          </button>
        </div>
      )}
    </div>
  );
};

export default SpriteMakerDrawingCanvas;
