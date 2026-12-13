// @flow
import * as React from 'react';
import { makeStyles } from '@material-ui/styles';
import { ColumnStackLayout, LineStackLayout } from '../../UI/Layout';
import Text from '../../UI/Text';
import TextButton from '../../UI/TextButton';

/**
 * The resolution actions render the game at a given height, in pixels.
 * 0 keeps the native resolution. The runtime caps the value at 2160.
 */
const MIN_RESOLUTION_HEIGHT = 0;
const MAX_RESOLUTION_HEIGHT = 2160;

const resolutionPresets = [
  0,
  60,
  90,
  120,
  144,
  180,
  240,
  270,
  300,
  360,
  400,
  432,
  480,
  540,
  576,
  600,
  640,
  720,
  768,
  800,
  864,
  900,
  960,
  1080,
  1152,
  1200,
  1280,
  1440,
  1800,
  2160,
];

const clampResolutionHeight = (height: number): number =>
  Math.min(
    MAX_RESOLUTION_HEIGHT,
    Math.max(MIN_RESOLUTION_HEIGHT, Math.round(height))
  );

const getResolutionHeightFromValue = (value: string): number => {
  const trimmedValue = value.trim();
  if (!trimmedValue) return MIN_RESOLUTION_HEIGHT;
  const height = Number(trimmedValue);
  return Number.isFinite(height)
    ? clampResolutionHeight(height)
    : MIN_RESOLUTION_HEIGHT;
};

const useStyles = makeStyles(theme => ({
  sliderArea: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '12px 0',
    width: '100%',
  },
  horizontalTrack: {
    position: 'relative',
    height: 8,
    flex: 1,
    borderRadius: 4,
    backgroundColor: theme.palette.divider,
    cursor: 'pointer',
    touchAction: 'none',
  },
  verticalTrack: {
    position: 'relative',
    width: 8,
    height: 140,
    borderRadius: 4,
    backgroundColor: theme.palette.divider,
    cursor: 'pointer',
    touchAction: 'none',
  },
  thumb: {
    position: 'absolute',
    width: 20,
    height: 20,
    borderRadius: '50%',
    backgroundColor: theme.palette.secondary.main,
    transform: 'translate(-50%, -50%)',
    boxShadow: theme.shadows[2],
    pointerEvents: 'none',
  },
  presetsContainer: {
    display: 'flex',
    flexWrap: 'wrap',
    maxHeight: 116,
    overflowY: 'auto',
    overflowX: 'hidden',
  },
}));

type ResolutionSliderProps = {|
  value: number,
  reversed: boolean,
  vertical: boolean,
  onChange: number => void,
|};

const ResolutionSlider = ({
  value,
  reversed,
  vertical,
  onChange,
}: ResolutionSliderProps): React.Node => {
  const classes = useStyles();
  const trackRef = React.useRef<?HTMLDivElement>(null);
  const [isDragging, setIsDragging] = React.useState(false);

  const valueFraction =
    (value - MIN_RESOLUTION_HEIGHT) /
    (MAX_RESOLUTION_HEIGHT - MIN_RESOLUTION_HEIGHT);
  // The thumb shows where the ball is. With a reversed direction, the ball
  // moves in the opposite way, so its position is mirrored.
  const thumbPosition = reversed ? 1 - valueFraction : valueFraction;

  const updateFromPointer = React.useCallback(
    (clientX: number, clientY: number) => {
      const track = trackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      // Normal direction: moving right (or down for a vertical slider)
      // increases the value.
      const rawPosition = vertical
        ? (clientY - rect.top) / rect.height
        : (clientX - rect.left) / rect.width;
      const boundedPosition = Math.min(1, Math.max(0, rawPosition));
      const effectivePosition = reversed
        ? 1 - boundedPosition
        : boundedPosition;
      onChange(
        clampResolutionHeight(
          MIN_RESOLUTION_HEIGHT +
            effectivePosition *
              (MAX_RESOLUTION_HEIGHT - MIN_RESOLUTION_HEIGHT)
        )
      );
    },
    [onChange, reversed, vertical]
  );

  const handleKeyDown = React.useCallback(
    (event: any) => {
      const isIncreaseKey = vertical
        ? event.key === 'ArrowDown'
        : event.key === 'ArrowRight';
      const isDecreaseKey = vertical
        ? event.key === 'ArrowUp'
        : event.key === 'ArrowLeft';
      if (!isIncreaseKey && !isDecreaseKey) return;

      event.preventDefault();
      const step = isIncreaseKey ? 60 : -60;
      onChange(clampResolutionHeight(value + (reversed ? -step : step)));
    },
    [onChange, reversed, value, vertical]
  );

  const trackProps = {
    ref: trackRef,
    role: 'slider',
    tabIndex: 0,
    'aria-valuemin': MIN_RESOLUTION_HEIGHT,
    'aria-valuemax': MAX_RESOLUTION_HEIGHT,
    'aria-valuenow': value,
    'aria-orientation': vertical ? 'vertical' : 'horizontal',
    onKeyDown: handleKeyDown,
    onPointerDown: (event: any) => {
      event.preventDefault();
      if (event.currentTarget.setPointerCapture) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      setIsDragging(true);
      updateFromPointer(event.clientX, event.clientY);
    },
    onPointerMove: (event: any) => {
      if (isDragging) updateFromPointer(event.clientX, event.clientY);
    },
    onPointerUp: (event: any) => {
      setIsDragging(false);
      if (event.currentTarget.releasePointerCapture) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    },
    onPointerCancel: () => setIsDragging(false),
  };

  const thumb = (
    <div
      className={classes.thumb}
      style={
        vertical
          ? { top: `${thumbPosition * 100}%`, left: '50%' }
          : { left: `${thumbPosition * 100}%`, top: '50%' }
      }
    />
  );

  if (vertical) {
    return (
      <ColumnStackLayout noMargin alignItems="center">
        <Text noMargin>
          {reversed ? MAX_RESOLUTION_HEIGHT : MIN_RESOLUTION_HEIGHT}
        </Text>
        <div className={classes.verticalTrack} {...trackProps}>
          {thumb}
        </div>
        <Text noMargin>
          {reversed ? MIN_RESOLUTION_HEIGHT : MAX_RESOLUTION_HEIGHT}
        </Text>
      </ColumnStackLayout>
    );
  }

  return (
    <LineStackLayout alignItems="center" noMargin expand>
      <Text noMargin>
        {reversed ? MAX_RESOLUTION_HEIGHT : MIN_RESOLUTION_HEIGHT}
      </Text>
      <div className={classes.horizontalTrack} {...trackProps}>
        {thumb}
      </div>
      <Text noMargin>
        {reversed ? MIN_RESOLUTION_HEIGHT : MAX_RESOLUTION_HEIGHT}
      </Text>
    </LineStackLayout>
  );
};

type Props = {|
  value: string,
  onChange: string => void,
|};

/**
 * Extra controls shown in the parameter editor of the resolution actions.
 * They drive the same parameter value as the expression field.
 */
export default function ResolutionHeightSlider({
  value,
  onChange,
}: Props): React.Node {
  const classes = useStyles();
  const [reversed, setReversed] = React.useState(false);
  const [vertical, setVertical] = React.useState(false);
  const resolutionHeight = getResolutionHeightFromValue(value);

  const setResolutionHeight = React.useCallback(
    (newHeight: number) => {
      onChange(String(clampResolutionHeight(newHeight)));
    },
    [onChange]
  );

  return (
    <ColumnStackLayout noMargin>
      <Text noMargin>
        {resolutionHeight === MIN_RESOLUTION_HEIGHT
          ? 'Native resolution'
          : `Render height: ${resolutionHeight} px`}
      </Text>
      <LineStackLayout noMargin>
        <TextButton
          label={reversed ? 'Direction: reversed' : 'Direction: normal'}
          onClick={() => setReversed(currentValue => !currentValue)}
        />
        <TextButton
          label={vertical ? 'Vertical' : 'Horizontal'}
          onClick={() => setVertical(currentValue => !currentValue)}
        />
      </LineStackLayout>
      <div className={classes.sliderArea}>
        <ResolutionSlider
          value={resolutionHeight}
          reversed={reversed}
          vertical={vertical}
          onChange={setResolutionHeight}
        />
      </div>
      <Text noMargin>Resolution presets</Text>
      <div className={classes.presetsContainer}>
        {resolutionPresets.map(resolutionPreset => (
          <TextButton
            key={resolutionPreset}
            primary={resolutionHeight === resolutionPreset}
            label={
              resolutionPreset === MIN_RESOLUTION_HEIGHT
                ? 'Native'
                : `${resolutionPreset}p`
            }
            onClick={() => setResolutionHeight(resolutionPreset)}
            style={{ margin: 2 }}
          />
        ))}
      </div>
    </ColumnStackLayout>
  );
}
