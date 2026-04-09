import { ComponentProps, useState, useEffect, ReactNode } from 'react';
import { motion } from 'motion/react';
import { getParam, useTutorialSlide, RDKCanvas, NoiseMovement } from '@adriansteffan/reactive';
import { PickingBar } from './ConfidenceRating';

export const NDOTS = getParam('ndots', 200, 'number', 'Number of dots to display');
export const DOTLIFETIME = getParam('dotlifetime', 100, 'number', 'Dot lifetime in milliseconds');
export const DOTSPEED = getParam('dotspeed', 120, 'number', 'Dot speed in pixels per second');
export const NOISE_MOVEMENT = getParam(
  'noiseMovement',
  'randomDirection',
  'string',
  'Noise dot movement type (randomDirection, randomWalk, randomTeleport)',
) as NoiseMovement;
export const KEY_LEFT = getParam('key_left', 'arrowleft', 'string', 'Key for leftward response');
export const KEY_RIGHT = getParam('key_right', 'arrowright', 'string', 'Key for rightward response');

const KEY_LABELS: Record<string, string> = {
  arrowleft: '<', arrowright: '>', arrowup: '^', arrowdown: 'v',
  ' ': 'Space', enter: 'Enter', tab: 'Tab',
};
export const keyLabel = (key: string) => KEY_LABELS[key.toLowerCase()] ?? key.toUpperCase();

const DemoRDK = (props: Partial<ComponentProps<typeof RDKCanvas>>) => (
  <RDKCanvas
    width={300}
    height={300}
    apertureWidth={250}
    apertureHeight={250}
    apertureShape='circle'
    coherence={0.5}
    direction={90}
    dotCount={NDOTS / 1.5}
    speed={DOTSPEED / 2}
    dotRadius={2}
    dotColor='white'
    dotLifetime={DOTLIFETIME}
    noiseMovement={NOISE_MOVEMENT}
    backgroundColor='#21294b'
    showBorder
    borderColor='white'
    reinsertMode='opposite'
    {...props}
  />
);

const FeedbackText = ({ correct }: { correct: boolean }) => (
  <motion.p
    key={correct ? 'correct' : 'incorrect'}
    initial={{ opacity: 0, y: 4 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.2 }}
    className={`text-lg font-bold ${correct ? 'text-green-400' : 'text-red-400'}`}
  >
    {correct ? 'Correct! Go on to the next slide.' : 'Try again!'}
  </motion.p>
);

const KeyBadge = ({ children }: { children: ReactNode }) => (
  <span className='inline-flex items-center justify-center px-1.5 py-0.5 mx-0.5 bg-white border border-black rounded text-black font-bold text-sm min-w-[1.5rem]'>
    {children}
  </span>
);

const PracticeSlide = ({ direction }: { direction: 'left' | 'right' }) => {
  const { unlock } = useTutorialSlide({ locked: true });
  const [answer, setAnswer] = useState<string | null>(null);
  const correctKey = direction === 'left' ? KEY_LEFT : KEY_RIGHT;
  const correct = answer === correctKey;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === KEY_LEFT || key === KEY_RIGHT) {
        e.preventDefault();
        setAnswer(key);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (correct) unlock();
  }, [correct, unlock]);

  return (
    <div className='flex flex-col items-center gap-4'>
      <p>
        Which direction are the dots generally moving? Press{' '}
        <KeyBadge>{keyLabel(KEY_LEFT)}</KeyBadge> or <KeyBadge>{keyLabel(KEY_RIGHT)}</KeyBadge> on
        your keyboard.
      </p>
      <div className='relative'>
        <DemoRDK
          coherence={0.8}
          direction={direction === 'left' ? 270 : 90}
          coherentDotColor={correct ? '#22c55e' : undefined}
        />
        {answer && (
          <div className='absolute -bottom-12 left-0 right-0 text-center'>
            <FeedbackText correct={correct} />
          </div>
        )}
      </div>
    </div>
  );
};

const ConfidenceIntroSlide = () => {
  const [confidence, setConfidence] = useState(50);

  return (
    <div className='flex flex-col items-center gap-10 w-full max-w-2xl'>
      <p className='max-w-lg leading-relaxed'>
        After each trial, you will rate how confident you are that you chose the correct direction
        on a scale of 0-100. 100% means you are sure you got it right, 0% means you are sure you
        got it wrong, and 50% means you are guessing. You will have a maximum of 5 seconds to submit
        your rating.
      </p>
      <div className='w-full flex flex-col items-center'>
        <PickingBar
          confidence={confidence}
          onConfidenceChange={setConfidence}
          layoutId='tutorial-practice-bar'
        />
      </div>
    </div>
  );
};

const ConfidencePracticeSlide = ({
  prompt,
  acceptRange,
}: {
  prompt: string;
  acceptRange: [number, number];
}) => {
  const { unlock } = useTutorialSlide({ locked: true });
  const [confidence, setConfidence] = useState(50);
  const [unlocked, setUnlocked] = useState(false);
  const [touched, setTouched] = useState(false);
  const [dragging, setDragging] = useState(false);

  const inRange = confidence >= acceptRange[0] && confidence <= acceptRange[1];

  useEffect(() => {
    if (touched && !dragging && inRange && !unlocked) {
      setUnlocked(true);
      unlock();
    }
  }, [touched, dragging, inRange, unlocked, unlock]);

  return (
    <div className='flex flex-col items-center gap-10 w-full max-w-2xl'>
      <p className='max-w-lg leading-relaxed'>{prompt}</p>
      <div className='w-full flex flex-col items-center'>
        <PickingBar
          confidence={confidence}
          onConfidenceChange={setConfidence}
          onDragStart={() => setDragging(true)}
          onDragEnd={() => {
            setDragging(false);
            setTouched(true);
          }}
          layoutId='tutorial-practice-bar'
        />
        <div className='mt-4 h-14 flex items-center'>
          {touched && !dragging && <FeedbackText correct={inRange} />}
        </div>
      </div>
    </div>
  );
};

const RDKSlide = ({
  children,
  rdkProps,
}: {
  children: ReactNode;
  rdkProps?: Partial<React.ComponentProps<typeof DemoRDK>>;
}) => (
  <div className='flex flex-col items-center gap-4'>
    <div className='h-20 flex items-center'>
      <p className='max-w-lg leading-relaxed'>{children}</p>
    </div>
    <DemoRDK {...rdkProps} />
  </div>
);

const StartSlide = () => (
  <div className='flex flex-col items-center'>
    <div className='max-w-lg flex flex-col gap-3'>
      <p className='leading-loose'>
        First, you will practice the moving dots task on its own.
      </p>
      <p className='leading-loose'>
        Place your fingers on <KeyBadge>{keyLabel(KEY_LEFT)}</KeyBadge> and{' '}
        <KeyBadge>{keyLabel(KEY_RIGHT)}</KeyBadge> and press <KeyBadge>Space</KeyBadge> to start.
      </p>
    </div>
  </div>
);

const rdkSlides: ReactNode[] = [
  <RDKSlide rdkProps={{ coherentDotColor: 'red', dotLifetime: -1 }}>
    In each round you will see clouds of moving dots. Some dots move together in one direction,
    while the rest move randomly.
  </RDKSlide>,

  <RDKSlide rdkProps={{ dotLifetime: -1 }}>In our trials, all dots will be white:</RDKSlide>,

  <RDKSlide>And to make it a bit harder, the dots will get continuously replaced:</RDKSlide>,

  <div className='flex flex-col items-center gap-6'>
    <p className='max-w-md leading-relaxed'>
      Your job is to decide whether the majority of the dots is moving left or right.
    </p>
    <p className='max-w-md leading-relaxed'>
      Press <KeyBadge>{keyLabel(KEY_LEFT)}</KeyBadge> if the dots move left,{' '}
      <KeyBadge>{keyLabel(KEY_RIGHT)}</KeyBadge> if the dots move right. You will have a maximum of 5
      seconds to respond.
    </p>
  </div>,

  <PracticeSlide direction='right' />,
  <PracticeSlide direction='left' />,
];

const confidenceSlides: ReactNode[] = [
  <ConfidenceIntroSlide />,
  <ConfidencePracticeSlide
    prompt='Imagine this scenario: In the previous trial with the moving dots the direction was hard to see, but you think you barely saw dots moving left and hence pressed the left key. Where would you place your confidence?'
    acceptRange={[55, 80]}
  />,
  <ConfidencePracticeSlide
    prompt='Imagine this scenario: In the previous trial with the moving dots, you were clearly confident that the dots were moving right, but you accidentally pressed left. Where would you place your confidence in your answer?'
    acceptRange={[0, 25]}
  />,
];

const ConditionSlide = () => (
  <div className='flex flex-col items-center gap-6'>
    <div className='max-w-lg flex flex-col gap-5 leading-relaxed'>
      <p>
        During the experiment, we will sometimes give you additional instructions on how to act
        during the moving dot trials. Please try to follow them as closely as you can.
      </p>
      <p>After each decision, you will rate your confidence in your answer.</p>
    </div>
  </div>
);

export function getTutorialSlides(): ReactNode[] {
  return [...rdkSlides, ...confidenceSlides, <ConditionSlide />, <StartSlide />];
}
