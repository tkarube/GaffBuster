import { memo } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import type { BoardOrientation, GraphPoint, MoveQuality, PlayerColor } from '../types/chess';
import { formatEvalScore, getEvalColorClass, getGraphDisplayEval } from '../utils/evaluation';

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: GraphPoint }>;
  userColor: PlayerColor | null;
}

const CustomTooltip = ({ active, payload, userColor }: CustomTooltipProps) => {
  if (!active || !payload || payload.length === 0) return null;

  const data = payload[0].payload;
  const displayVal = formatEvalScore(data.eval);
  const colorClass = getEvalColorClass(data.eval, userColor);

  return (
    <div className="custom-graph-tooltip-mini">
      M{data.move}: <span className={`tooltip-eval-val ${colorClass}`}>{displayVal}</span>
    </div>
  );
};

interface CustomDotProps {
  cx?: number;
  cy?: number;
  payload?: GraphPoint;
  currentIndex: number;
}

const QUALITY_DOT_COLORS: Record<MoveQuality, string> = {
  brilliant: '#26c2a3',
  great: '#5c8d4d',
  best: '#85a94e',
  mistake: '#ffa459',
  miss: '#ff3b3b',
  blunder: '#ca3431',
  normal: '#4caf50'
};

const CustomDot = ({ cx, cy, payload, currentIndex }: CustomDotProps) => {
  if (!payload || cx === undefined || cy === undefined) return null;
  const q: MoveQuality = payload.quality || 'normal';
  const color = QUALITY_DOT_COLORS[q] || QUALITY_DOT_COLORS.normal;
  const isCurrent = payload.move === currentIndex;
  const baseRadius =
    q === 'brilliant' || q === 'blunder' || q === 'miss' ? 4 : q === 'normal' ? 1.5 : 3;
  const radius = isCurrent ? Math.max(baseRadius, 4) : baseRadius;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={radius}
      fill={color}
      stroke={isCurrent ? '#ffffff' : 'none'}
      strokeWidth={isCurrent ? 1.5 : 0}
    />
  );
};

interface ChartMouseState {
  activeTooltipIndex?: number | string | null;
}

interface EvaluationGraphViewProps {
  data: GraphPoint[];
  currentIndex: number;
  onJump: (index: number) => void;
  branchingPoint: number | null;
  userColor: PlayerColor | null;
  boardOrientation: BoardOrientation;
  onHover?: (index: number | null, evalLabel: string | null) => void;
}

export const EvaluationGraphView = memo(
  ({
    data,
    currentIndex,
    onJump,
    branchingPoint,
    userColor,
    boardOrientation,
    onHover
  }: EvaluationGraphViewProps) => {
    if (data.length === 0) {
      return <div className="graph-empty-placeholder">Analyzing...</div>;
    }

    // Match vertical orientation to board orientation (Up = bottom player's advantage)
    const orientedData = data.map((d) => ({
      ...d,
      displayEval: getGraphDisplayEval(d.eval, boardOrientation)
    }));

    const parseIdx = (state: ChartMouseState): number | null => {
      if (state?.activeTooltipIndex === undefined || state.activeTooltipIndex === null) {
        return null;
      }
      const num = Number(state.activeTooltipIndex);
      return Number.isNaN(num) ? null : num;
    };

    const handleClick = (state: ChartMouseState) => {
      const idx = parseIdx(state);
      if (idx !== null) {
        onJump(idx);
        window.focus();
      }
    };

    const handleMouseMove = (state: ChartMouseState) => {
      if (!onHover) return;
      const idx = parseIdx(state);
      if (idx !== null) {
        const point = data[idx] || data[0];
        onHover(idx, formatEvalScore(point.eval));
      } else {
        onHover(null, null);
      }
    };

    return (
      <div
        className="graph-wrapper-relative"
        onMouseLeave={() => {
          if (onHover) onHover(null, null);
        }}
      >
        <ResponsiveContainer width="100%" height={100}>
          <LineChart
            data={orientedData}
            onClick={handleClick}
            onMouseMove={handleMouseMove}
            margin={{ top: 10, right: 5, left: 5, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
            <XAxis dataKey="move" hide />
            <YAxis domain={[-10, 10]} hide />
            <Tooltip
              content={<CustomTooltip userColor={userColor} />}
              isAnimationActive={false}
              cursor={false}
              active={false}
            />
            <ReferenceLine y={0} stroke="#444" />
            {branchingPoint !== null && (
              <ReferenceLine
                x={branchingPoint}
                stroke="#ff9800"
                strokeWidth={1}
                strokeDasharray="5 5"
              />
            )}
            <ReferenceLine x={currentIndex} stroke="#4caf50" strokeWidth={2} strokeDasharray="3 3" />
            <Line
              type="monotone"
              dataKey="displayEval"
              stroke="#4caf50"
              strokeWidth={2}
              dot={<CustomDot currentIndex={currentIndex} />}
              activeDot={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }
);
