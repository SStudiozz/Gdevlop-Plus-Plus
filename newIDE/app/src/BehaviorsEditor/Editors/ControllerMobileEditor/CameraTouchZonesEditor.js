// @flow
import * as React from 'react';
import { Column, Line } from '../../../UI/Grid';
import Text from '../../../UI/Text';
import RaisedButton from '../../../UI/RaisedButton';

type Zone = { id: number; points: Array<{ x: number; y: number }>; mode: 'draw' | 'erase' };

type Props = {|
  value: string,
  onChange: (value: string) => void,
  width?: number,
  height?: number,
|};

const CameraTouchZonesEditor = (props: Props): React.Node => {
  const { value, onChange, width = 320, height = 200 } = props;
  const canvasRef = React.useRef(null);
  const [zones, setZones] = React.useState<Array<Zone>>(() => {
    try {
      return value ? JSON.parse(value) : [];
    } catch (e) {
      return [];
    }
  });
  const [mode, setMode] = React.useState<'draw' | 'erase'>('draw');
  const [drawing, setDrawing] = React.useState(false);
  const currentPoints = React.useRef<Array<{ x: number; y: number }>>([]);

  const redraw = React.useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#f0f0f0';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    zones.forEach(zone => {
      ctx.strokeStyle = zone.mode === 'erase' ? '#ff4444' : '#4488ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      zone.points.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    });
  }, [zones]);

  React.useEffect(() => {
    redraw();
  }, [redraw]);

  const getPos = (e: any) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height),
    };
  };

  const handlePointerDown = (e: any) => {
    setDrawing(true);
    currentPoints.current = [getPos(e)];
  };
  const handlePointerMove = (e: any) => {
    if (!drawing) return;
    currentPoints.current.push(getPos(e));
    // live preview
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    redraw();
    ctx.strokeStyle = mode === 'erase' ? '#ff4444' : '#4488ff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    currentPoints.current.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
  };
  const handlePointerUp = () => {
    if (!drawing) return;
    setDrawing(false);
    const pts = currentPoints.current.slice();
    if (pts.length < 2) return;
    let updated = zones;
    if (mode === 'erase') {
      // Remove any zone that has a point close to the erase stroke.
      const threshold = 12;
      updated = zones.filter(zone => {
        for (const zp of zone.points) {
          for (const ep of pts) {
            const dx = zp.x - ep.x;
            const dy = zp.y - ep.y;
            if (dx * dx + dy * dy <= threshold * threshold) {
              return false;
            }
          }
        }
        return true;
      });
    } else {
      const newZone: Zone = { id: Date.now(), points: pts, mode };
      updated = [...zones, newZone];
    }
    setZones(updated);
    onChange(JSON.stringify(updated));
    currentPoints.current = [];
  };

  const clearAll = () => {
    setZones([]);
    onChange('[]');
  };

  return (
    <Column>
      <Line>
        <RaisedButton
          label="Draw"
          primary={mode === 'draw'}
          onClick={() => setMode('draw')}
        />
        <RaisedButton
          label="Erase"
          primary={mode === 'erase'}
          onClick={() => setMode('erase')}
        />
        <RaisedButton label="Clear" onClick={clearAll} />
      </Line>
      <Text size="body">
        Draw freehand zones on the canvas. Erase removes the last zone.
      </Text>
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        style={{ border: '1px solid #ccc', touchAction: 'none' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />
    </Column>
  );
};

export default CameraTouchZonesEditor;
