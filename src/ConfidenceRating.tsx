import { useState, useEffect, useRef, useCallback } from 'react';
import { motion } from 'motion/react';
import {
  BaseComponentProps,
  registerFlattener,
  registerSimulation,
  uniform,
  useTheme,
  t,
  DARK_BG_CLASS,
} from '@adriansteffan/reactive';

const BORDER = 'border-4 border-black';
const SHADOW = '6px 6px 0px #000';

const TICK_MARKS = [
  { pos: 0, label: 'Sure\nwrong' },
  { pos: 25, label: 'Probably\nwrong' },
  { pos: 50, label: 'Uncertain' },
  { pos: 75, label: 'Probably\ncorrect' },
  { pos: 100, label: 'Sure\ncorrect' },
] as const;

const TickMarks = () => (
  <div className='relative w-full h-14 mt-2 select-none'>
    {TICK_MARKS.map(({ pos, label }) => (
      <div key={pos} className='absolute -translate-x-1/2' style={{ left: `${pos}%` }}>
        <div className='w-1 h-3 bg-gray-500 mx-auto' />
        <span className='text-xs font-bold text-gray-400 block text-center mt-1 whitespace-pre-line leading-tight'>
          {label}
        </span>
      </div>
    ))}
  </div>
);

export const PickingBar = ({
  confidence,
  onConfidenceChange,
  onDragStart,
  onDragEnd,
  layoutId = 'confidence-bar',
}: {
  confidence: number | null;
  onConfidenceChange: (value: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  layoutId?: string;
}) => {
  const barRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);

  const updateConfidence = useCallback(
    (clientX: number) => {
      if (!barRef.current) return;
      const rect = barRef.current.getBoundingClientRect();
      const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
      onConfidenceChange(Math.round(pct));
    },
    [onConfidenceChange],
  );

  useEffect(() => {
    const onMove = (e: MouseEvent) => isDraggingRef.current && updateConfidence(e.clientX);
    const onTouchMove = (e: TouchEvent) =>
      isDraggingRef.current && e.touches[0] && updateConfidence(e.touches[0].clientX);
    const onUp = () => {
      const wasDragging = isDraggingRef.current;
      isDraggingRef.current = false;
      if (wasDragging) onDragEnd?.();
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('touchmove', onTouchMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchend', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchend', onUp);
    };
  }, [updateConfidence, onDragEnd, onDragStart]);

  const BAR_CLASS = `relative w-full h-16 bg-gray-600 overflow-hidden ${BORDER}`;
  const BAR_STYLE = { boxShadow: SHADOW };

  return (
    <>
      <motion.div
        layout='position'
        layoutId={`${layoutId}-pct`}
        className='w-full mb-6'
        transition={{ duration: 0.5, ease: 'easeInOut' }}
      >
        <div className='flex items-baseline justify-center'>
          <span className='text-8xl font-black tabular-nums text-white'>
            {confidence ?? ' '}
          </span>
          <span className='text-4xl font-bold text-gray-400 ml-2'>%</span>
        </div>
      </motion.div>

      <motion.div
        layout
        layoutId={layoutId}
        ref={barRef}
        className={`${BAR_CLASS} cursor-pointer`}
        style={BAR_STYLE}
        onMouseDown={(e) => {
          isDraggingRef.current = true;
          updateConfidence(e.clientX);
          onDragStart?.();
        }}
        onTouchStart={(e) => {
          isDraggingRef.current = true;
          updateConfidence(e.touches[0].clientX);
          onDragStart?.();
        }}
        transition={{ duration: 0.5, ease: 'easeInOut' }}
      >
        {confidence !== null && (
          <>
            <motion.div
              className='absolute top-0 h-full z-10 pointer-events-none'
              style={{
                left: `${confidence}%`,
                transform: 'translateX(-50%)',
                width: 4,
                backgroundColor: '#ffffff',
                boxShadow: '0 0 10px rgba(255,255,255,0.5)',
              }}
            />
            <div
              className='absolute top-1/2 w-6 h-10 bg-white border-2 border-black z-20 cursor-pointer'
              style={{ left: `${confidence}%`, transform: 'translate(-50%, -50%)' }}
            />
          </>
        )}
      </motion.div>

      <motion.div layout className='w-full' transition={{ duration: 0.5, ease: 'easeInOut' }}>
        <TickMarks />
      </motion.div>
    </>
  );
};

registerFlattener('ConfidenceRating', 'confidence');

registerSimulation(
  'ConfidenceRating',
  (trialProps, _experimentState, simulators, participant) => {
    const result = simulators.pickConfidence(trialProps, participant);
    const pickingRT = result.value.pickingRT;
    const timedOut = pickingRT > (trialProps.timeout ?? 5000);

    if (timedOut) {
      return {
        responseData: { userConfidence: null, pickingRT: null, timedOut: true },
        participantState: result.participantState,
        duration: (trialProps.timeout ?? 5000) + (trialProps.timeoutDuration ?? 1000),
      };
    }

    const postDur = trialProps.postMessage?.duration ?? 0;
    return {
      responseData: { userConfidence: result.value.userConfidence, pickingRT, timedOut: false },
      participantState: result.participantState,
      duration: pickingRT + postDur,
    };
  },
  {
    pickConfidence: (_trialProps: any, participant: any) => ({
      value: { userConfidence: Math.floor(uniform(0, 101)), pickingRT: uniform(1000, 4000) },
      participantState: participant,
    }),
  },
);

export interface ConfidenceRatingProps extends BaseComponentProps {
  timeout?: number;
  timeoutMessage?: string;
  timeoutDuration?: number;
  /** Initial slider position. If undefined, no thumb is shown until the participant clicks. */
  defaultConfidence?: number;
  /** Message shown after confidence submission, before advancing (e.g., "Incorrect") */
  postMessage?: { content: string; duration: number };
}

export const ConfidenceRating = ({
  next,
  timeout = 5000,
  timeoutMessage = 'Too slow. Please respond faster.',
  timeoutDuration = 1000,
  defaultConfidence,
  postMessage,
}: ConfidenceRatingProps) => {
  const [confidence, setConfidence] = useState<number | null>(defaultConfidence ?? null);
  const [phase, setPhase] = useState<'picking' | 'postMessage' | 'timeout'>('picking');

  const pickingStartRef = useRef(performance.now());
  const pickingRTRef = useRef(0);
  const calledRef = useRef(false);

  const finish = useCallback(
    (data: Record<string, unknown>) => {
      if (calledRef.current) return;
      calledRef.current = true;
      next(data);
    },
    [next],
  );

  const handleSubmit = useCallback(() => {
    if (phase !== 'picking' || confidence === null) return;
    pickingRTRef.current = performance.now() - pickingStartRef.current;
    if (postMessage) {
      setPhase('postMessage');
    } else {
      finish({
        userConfidence: confidence,
        pickingRT: pickingRTRef.current,
        timedOut: false,
      });
    }
  }, [phase, confidence, postMessage, finish]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!calledRef.current && phase === 'picking') setPhase('timeout');
    }, timeout);
    return () => clearTimeout(timer);
  }, [timeout, phase]);

  useEffect(() => {
    if (phase !== 'timeout') return;
    const timer = setTimeout(() => {
      if (postMessage) {
        setPhase('postMessage');
      } else {
        // Preserve the last-picked value (null if they never clicked); pickingRT null since they never submitted.
        finish({ userConfidence: confidence, pickingRT: null, timedOut: true });
      }
    }, timeoutDuration);
    return () => clearTimeout(timer);
  }, [phase, timeoutDuration, postMessage, finish, confidence]);

  useEffect(() => {
    if (phase !== 'postMessage' || !postMessage) return;
    const timedOut = pickingRTRef.current === 0;
    const timer = setTimeout(() => {
      finish({
        userConfidence: confidence,
        pickingRT: timedOut ? null : pickingRTRef.current,
        timedOut,
      });
    }, postMessage.duration);
    return () => clearTimeout(timer);
  }, [phase, postMessage, confidence, finish]);

  const theme = useTheme();
  const container = `${DARK_BG_CLASS} min-h-screen flex items-center justify-center p-8 select-none ${t(theme).text}`;
  const messageScreen = (text: string) => (
    <div className={container}>
      <h2 className='text-3xl font-black text-center text-white whitespace-pre-line'>{text}</h2>
    </div>
  );

  if (phase === 'timeout') return messageScreen(timeoutMessage);
  if (phase === 'postMessage' && postMessage) return messageScreen(postMessage.content);

  return (
    <div className={container}>
      <div className='flex flex-col items-center w-full max-w-2xl'>
        <h2 className='text-2xl font-black mb-6 text-center'>
          How confident are you that your answer was correct?
        </h2>
        <PickingBar confidence={confidence} onConfidenceChange={setConfidence} />
        <button
          onClick={handleSubmit}
          disabled={confidence === null}
          className={`mt-10 px-12 py-3 bg-white text-black text-xl border-4 border-black rounded-2xl font-bold uppercase tracking-wider shadow-[4px_4px_0px_#000] transition-all duration-100 ${
            confidence === null
              ? 'opacity-40 cursor-not-allowed'
              : 'cursor-pointer hover:translate-x-1 hover:translate-y-1 hover:shadow-none active:translate-x-1 active:translate-y-1 active:shadow-none'
          }`}
        >
          SUBMIT
        </button>
      </div>
    </div>
  );
};
