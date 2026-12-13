// @flow
import * as React from 'react';
import {
  type SpriteMakerDocument,
  getAnimationDuration,
  renderDocumentAtTime,
} from './SpriteMakerTypes';

type Props = {|
  document: SpriteMakerDocument,
  timeInSeconds: number,
  width: number,
  height: number,
  transparentBackground?: boolean,
  backgroundColor?: string,
|};

/**
 * Display the drawing (all its parts positioned by the animation) at a given
 * time.
 */
export const SpriteMakerPreview = ({
  document,
  timeInSeconds,
  width,
  height,
  transparentBackground,
  backgroundColor,
}: Props): React.Node => {
  const canvasRef = React.useRef<?HTMLCanvasElement>(null);

  React.useEffect(
    () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      renderDocumentAtTime(document, timeInSeconds, canvas, {
        transparentBackground,
        backgroundColor,
      }).catch(error =>
        console.error('Unable to render the drawing preview:', error)
      );
    },
    // Re-render the preview when the drawing or its animation changes.
    [document, timeInSeconds, transparentBackground, backgroundColor]
  );

  const aspectRatio = document.width / Math.max(1, document.height);
  const previewWidth = Math.min(width, height * aspectRatio);
  const previewHeight = previewWidth / aspectRatio;

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: previewWidth,
        height: previewHeight,
        borderRadius: 6,
        background: transparentBackground ? 'transparent' : '#1e2026',
        imageRendering: 'auto',
      }}
    />
  );
};

export type SpriteMakerPlayback = {|
  isPlaying: boolean,
  timeInSeconds: number,
  setIsPlaying: boolean => void,
|};

/**
 * Play the animation of a drawing in a loop.
 */
export const useSpriteMakerPlayback = (
  document: SpriteMakerDocument
): SpriteMakerPlayback => {
  const [isPlaying, setIsPlaying] = React.useState<boolean>(false);
  const [timeInSeconds, setTimeInSeconds] = React.useState<number>(0);
  const startTimeRef = React.useRef<number>(0);
  const frameRequestRef = React.useRef<?number>(null);

  React.useEffect(
    () => {
      if (!isPlaying) {
        if (frameRequestRef.current)
          cancelAnimationFrame(frameRequestRef.current);
        return;
      }
      const duration = getAnimationDuration(document);
      startTimeRef.current = performance.now() - timeInSeconds * 1000;
      const step = () => {
        const elapsed = (performance.now() - startTimeRef.current) / 1000;
        setTimeInSeconds(elapsed % Math.max(1 / 60, duration));
        frameRequestRef.current = requestAnimationFrame(step);
      };
      frameRequestRef.current = requestAnimationFrame(step);
      return () => {
        if (frameRequestRef.current)
          cancelAnimationFrame(frameRequestRef.current);
      };
    },
    // The animation is restarted when the document changes, so that edited
    // key frames are visible immediately. `timeInSeconds` is only read to
    // avoid a jump when playing is resumed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isPlaying, document]
  );

  return { isPlaying, timeInSeconds, setIsPlaying };
};

export default SpriteMakerPreview;
