/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  ExperimentRunner,
  ExperimentConfig,
  getParam,
  registerArrayExtensions,
  RandomDotKinematogram,
  RDKProps,
  simulateDDMTrial,
  mapDDMChoice,
  uniform,
  selectPrevTrialData,
  DARK_BG_PLAIN_CLASS,
} from '@adriansteffan/reactive';

registerArrayExtensions();
import { ConfidenceRating } from './ConfidenceRating';
import { getTutorialSlides, NDOTS, DOTSPEED, DOTLIFETIME, NOISE_MOVEMENT, KEY_LEFT, KEY_RIGHT, keyLabel } from './tutorial';

const config: ExperimentConfig = { showProgressBar: false, theme: 'dark' as const };

const COHERENCES = getParam('coherences', [0.1, 0.2, 0.4], 'json', 'Coherence levels (must be exactly 3 values for now)') as number[];
const RDK_TIMEOUT = getParam('rdkTimeout', 5000, 'number', 'Max RDK response time (ms)');
const CONFIDENCE_TIMEOUT = getParam('confTimeout', 5000, 'number', 'Max confidence rating time (ms)');
const FEEDBACK_DURATION = 1000;
const INSTRUCTION_DURATION = 1000;

const NBLOCKS = getParam('nblocks', 4, 'number', 'Number of main experiment blocks (must be even)');
const NTRIALS_PER_BLOCK = getParam('trialsPerBlock', 30, 'number', 'Trials per block (must be a multiple of 6)');

const NPRACTICE1 = getParam('npractice1', 20, 'number', 'Trials per practice 1 batch (must be even)');
const NPRACTICE2 = getParam('npractice2', 18, 'number', 'Trials in practice 2 (must be a multiple of 6)');
const PRACTICE1_COHERENCE = 0.5;
const PRACTICE1_ACCURACY_THRESHOLD = 0.85;

const startWithSpeed = getParam('startWithSpeed', uniform(0, 1) < 0.5, 'boolean', 'Whether the first block is speed (true) or accuracy (false)', 'random');

type Condition = 'speed' | 'accuracy';

const commonRdkProps: Partial<RDKProps> = {
  validKeys: [KEY_LEFT, KEY_RIGHT],
  responseEndsTrial: true,
  fixationTime: 500,
  dotCount: NDOTS,
  speed: DOTSPEED,
  dotRadius: 3,
  dotColor: 'white',
  dotLifetime: DOTLIFETIME,
  apertureShape: 'circle',
  apertureWidth: 500,
  apertureHeight: 500,
  noiseMovement: NOISE_MOVEMENT,
  reinsertMode: 'opposite',
  showFixation: true,
  showBorder: true,
  borderColor: 'white',
  backgroundColor: '#21294b',
  responseHint: `Press ${keyLabel(KEY_LEFT)} or ${keyLabel(KEY_RIGHT)} to respond`,
};

// Universal RDK timeout feedback (all conditions + practice)
const TIMEOUT_FEEDBACK = {
  onTimeout: { content: 'Too slow. Please respond faster.', duration: FEEDBACK_DURATION },
} as const;

const CONDITION_CONFIG = {
  speed: {
    instruction: { content: 'Make a Fast Decision', duration: INSTRUCTION_DURATION },
  },
  accuracy: {
    instruction: { content: 'Make an Accurate Decision', duration: INSTRUCTION_DURATION },
  },
} as const;

const INCORRECT_MESSAGE = { content: 'Direction decision: \nIncorrect', duration: FEEDBACK_DURATION } as const;

// --- Simulators ---

const CONDITION_PARAMS: Record<string, { boundary: number; noise: number; confidenceBias: number }> = {
  speed: { boundary: 0.3, noise: 0.025, confidenceBias: -10 },
  accuracy: { boundary: 1.2, noise: 0.015, confidenceBias: 10 },
};
const DEFAULT_PARAMS = { boundary: 0.6, noise: 0.02, confidenceBias: 0 };

const rdkRespond = (trialProps: any, participant: any) => {
  const params = CONDITION_PARAMS[trialProps.condition] ?? DEFAULT_PARAMS;

  const ddm = simulateDDMTrial({
    driftRate: { type: 'normal', mean: 0.008 * (trialProps.coherence ?? 0.5), sd: 0.0015 },
    boundaries: params.boundary,
    startingPoint: 0,
    noiseLevel: params.noise,
    sensoryDelay: { type: 'uniform', min: 150, max: 250 },
    motorDelay: { type: 'uniform', min: 130, max: 210 },
    timeLimit: trialProps.duration > 0 ? trialProps.duration : 10000,
    stimOffset: trialProps.stimulusDuration ?? trialProps.duration ?? 2000,
    postStimStrategy: { type: 'continue', residualDrift: 0.3, noiseMultiplier: 1.5 },
  });
  const key = mapDDMChoice(ddm.choice, trialProps.validKeys, trialProps.correctResponse);
  const rt = ddm.rt ?? Infinity;

  // Map 1/RT -> confidence in [50, 100]
  const rtFast = 300;
  const rtSlow = (trialProps.stimulusDuration ?? trialProps.duration ?? 5000) + 500;
  const speed = 1 / rt;
  const normalized = (speed - 1 / rtSlow) / (1 / rtFast - 1 / rtSlow);
  const clamped = Math.max(0, Math.min(1, normalized));
  const lastConf = Math.max(
    0,
    Math.min(100, Math.round(50 + 50 * clamped + params.confidenceBias + uniform(-5, 5))),
  );

  return {
    value: { rt: key ? rt : null, response: key },
    participantState: { ...participant, lastConf },
  };
};

const pickConfidence = (_trialProps: any, participant: any) => ({
  value: {
    userConfidence: participant.lastConf ?? 75,
    pickingRT: uniform(1000, 4000),
  },
  participantState: participant,
});

const trialTypes = COHERENCES.flatMap((coherence) => [
  { coherence, direction: 270, correctResponse: KEY_LEFT },
  { coherence, direction: 90, correctResponse: KEY_RIGHT },
]);

function generateTrial(
  trial: { coherence: number; direction: number; correctResponse: string; condition?: Condition },
  prefix: string,
  index: number,
  blockIndex?: number,
) {
  const trialId = `${prefix}_${index}`;
  const meta = { trialId, blockIndex, trialIndex: index };

  return [
    {
      name: `${prefix}_rdk_${index}`,
      type: 'RandomDotKinematogram',
      metadata: meta,
      props: {
        ...commonRdkProps,
        duration: RDK_TIMEOUT,
        coherence: trial.coherence,
        direction: trial.direction,
        correctResponse: trial.correctResponse,
        condition: trial.condition,
        feedback: TIMEOUT_FEEDBACK,
      } as RDKProps,
      simulators: { respond: rdkRespond },
    },
    {
      type: 'IF_BLOCK',
      cond: (data: any[]) => data[data.length - 1]?.responseData?.rt !== null,
      timeline: [
        {
          name: `${prefix}_conf_${index}`,
          type: 'ConfidenceRating',
          metadata: meta,
          props: (data: any[]) => {
            const isCorrect = selectPrevTrialData(data, 'RandomDotKinematogram')?.responseData?.correct ?? true;
            return {
              timeout: CONFIDENCE_TIMEOUT,
              postMessage: trial.condition && !isCorrect ? INCORRECT_MESSAGE : undefined,
            };
          },
          simulators: { pickConfidence },
        },
      ],
    },
  ];
}


// Props are dynamic so each WHILE_BLOCK iteration gets freshly randomized directions
const practice1Timeline = Array.from({ length: NPRACTICE1 }, (_, i) => ({
  name: `p1_rdk_${i}`,
  type: 'RandomDotKinematogram',
  props: () => {
    const goLeft = Math.random() < 0.5;
    return {
      ...commonRdkProps,
      duration: RDK_TIMEOUT,
      coherence: PRACTICE1_COHERENCE,
      direction: goLeft ? 270 : 90,
      correctResponse: goLeft ? KEY_LEFT : KEY_RIGHT,
      feedback: {
        onCorrect: { content: 'Correct', duration: FEEDBACK_DURATION },
        onIncorrect: { content: 'Incorrect', duration: FEEDBACK_DURATION },
        onTimeout: { content: 'Too slow. Please respond faster.', duration: FEEDBACK_DURATION },
      },
    } as RDKProps;
  },
  simulators: { respond: rdkRespond },
}));

const practice2Timeline = Array.from({ length: Math.ceil(NPRACTICE2 / trialTypes.length) })
  .flatMap(() => [...trialTypes])
  .shuffle()
  .slice(0, NPRACTICE2)
  .flatMap((trial, i) => generateTrial(trial, 'p2', i));

const blockOrder: Condition[] = Array.from({ length: NBLOCKS }, (_, i) =>
  (i % 2 === 0) === startWithSpeed ? 'speed' : 'accuracy',
);

const mainTimeline = blockOrder.flatMap((condition, blockIndex) => [
  // Break screen between blocks (skip before the first block)
  ...(blockIndex > 0
    ? [
        {
          name: `block${blockIndex}_break`,
          type: 'Text',
          props: {
            centered: true,
            allowedKeys: [' ', 'Enter'],
            buttonText: '',
            content: (
              <div className='flex flex-col gap-5 leading-relaxed'>
                <p>Take a short break.</p>
                <p>
                  Place your fingers on{' '}
                  <span className='inline-flex items-center justify-center px-1.5 py-0.5 mx-0.5 bg-white border border-black rounded text-black font-bold text-sm min-w-[1.5rem]'>
                    {keyLabel(KEY_LEFT)}
                  </span>{' '}
                  and{' '}
                  <span className='inline-flex items-center justify-center px-1.5 py-0.5 mx-0.5 bg-white border border-black rounded text-black font-bold text-sm min-w-[1.5rem]'>
                    {keyLabel(KEY_RIGHT)}
                  </span>{' '}
                  and press Space to continue.
                </p>
              </div>
            ),
          },
        },
      ]
    : []),
  // Block instruction (timed, 1000ms)
  {
    name: `block${blockIndex}_instruction`,
    type: 'Text',
    props: {
      centered: true,
      containerClass: DARK_BG_PLAIN_CLASS,
      duration: CONDITION_CONFIG[condition].instruction.duration,
      content: (
        <h2 className='text-3xl font-bold'>
          {CONDITION_CONFIG[condition].instruction.content}
        </h2>
      ),
    },
  },
  ...Array.from({ length: Math.ceil(NTRIALS_PER_BLOCK / trialTypes.length) })
    .flatMap(() => [...trialTypes])
    .shuffle()
    .slice(0, NTRIALS_PER_BLOCK)
    .flatMap((trial, i) => generateTrial({ ...trial, condition }, `block${blockIndex}`, i, blockIndex)),
]);

export const experiment = [
  {
    name: 'device_check',
    type: 'CheckDevice',
    props: {
      check: (info: { isMobile: boolean }) => !info.isMobile,
      content: (
        <p>
          This experiment requires a desktop or laptop computer with a keyboard. Please switch to a
          non-mobile device to participate.
        </p>
      ),
    },
  },

  {
    name: 'welcome',
    type: 'Text',
    props: {
      animate: true,
      content: (
        <div className='flex flex-col gap-5 leading-relaxed'>
          <h1 className='text-3xl font-bold'>Welcome!</h1>
          <p>
            Thank you for your interest in our study. On the next page you will find important
            information about the study and your participation. Please read it carefully before
            continuing.
          </p>
        </div>
      ),
    },
  },

  {
    name: 'consent',
    type: 'Text',
    props: {
      animate: true,
      buttonText: 'I agree',
      content: (
        <div className='flex flex-col gap-5 leading-relaxed'>
          <h2 className='text-2xl font-bold'>Participant Information</h2>
          <p>[Some legal consent talk here]</p>
          <p>
            If you agree, please click the button below. Otherwise please go back to Prolific and
            return the study so another participant can partake.
          </p>
        </div>
      ),
    },
  },

  {
    name: 'enter_fullscreen',
    type: 'EnterFullscreen',
    props: {
      animate: true,
      buttonText: 'Enter Fullscreen Mode',
      content: (
        <p>
          This experiment works best in fullscreen mode. <br />
          Please click the button below to continue.
        </p>
      ),
    },
  },

  {
    name: 'tutorial',
    type: 'Tutorial',
    props: {
      nextKey: ' ',
      backKey: false,
      slides: getTutorialSlides(),
    },
  },

  { type: 'UPDATE_STORE', fun: () => ({ practice1Complete: false }) },

  {
    type: 'WHILE_BLOCK',
    cond: (_data: any, store: any) => !store?.practice1Complete,
    timeline: [
      ...practice1Timeline,
      {
        type: 'UPDATE_STORE',
        fun: (data: any[]) => {
          const lastBatch = data.filter((d: any) => d.name?.startsWith('p1_rdk_')).slice(-NPRACTICE1);
          const responded = lastBatch.filter((d: any) => d.responseData?.rt !== null);
          const correct = responded.filter((d: any) => d.responseData?.correct);
          const accuracy = responded.length > 0 ? correct.length / responded.length : 0;
          return {
            practice1Complete: lastBatch.length >= NPRACTICE1 && accuracy >= PRACTICE1_ACCURACY_THRESHOLD,
          };
        },
      },
      {
        type: 'IF_BLOCK',
        cond: (_data: any, store: any) => !store?.practice1Complete,
        timeline: [
          {
            name: 'practice1_retry',
            type: 'Text',
            props: {
              centered: true,
              content: (
                <p className='leading-relaxed'>
                  Your accuracy is not yet high enough. Let&apos;s practice some more.
                </p>
              ),
            },
          },
        ],
      },
    ],
  },

  {
    name: 'practice2_intro',
    type: 'Text',
    props: {
      centered: true,
      allowedKeys: [' ', 'Enter'],
      buttonText: '',
      content: (
        <div className='flex flex-col gap-4 leading-relaxed'>
          <h2 className='text-2xl font-bold'>Practice Block 2</h2>
          <p>
            Now you will also practice rating your confidence after each decision. Use the slider to
            indicate how confident you are that your answer was correct.
          </p>
          <p>
            Place your fingers on{' '}
            <span className='inline-flex items-center justify-center px-1.5 py-0.5 mx-0.5 bg-white border border-black rounded text-black font-bold text-sm min-w-[1.5rem]'>
              {keyLabel(KEY_LEFT)}
            </span>{' '}
            and{' '}
            <span className='inline-flex items-center justify-center px-1.5 py-0.5 mx-0.5 bg-white border border-black rounded text-black font-bold text-sm min-w-[1.5rem]'>
              {keyLabel(KEY_RIGHT)}
            </span>{' '}
            and press Space to continue.
          </p>
        </div>
      ),
    },
  },

  ...practice2Timeline,

  {
    name: 'practice_end',
    type: 'Text',
    props: {
      centered: true,
      content: (
        <div className='flex flex-col gap-1'>
          <h1>Practice complete!</h1>
          <p className='leading-relaxed'>The real experiment will now begin.</p>
        </div>
      ),
    },
  },

  ...mainTimeline,

  {
    name: 'upload',
    type: 'Upload',
    props: {
      centered: true,
      autoUpload: false,
      sessionData: {
        startCondition: startWithSpeed ? 'speed' : 'accuracy',
      },
    },
  },
  {
    name: 'exit_fullscreen',
    type: 'ExitFullscreen',
    props: {},
  },
  {
    name: 'end',
    type: 'ProlificEnding',
    props: {
      animate: true,
      prolificCode: import.meta.env?.VITE_PROLIFIC_CODE || undefined,
    },
  },
];

export default function Experiment() {
  return (
    <ExperimentRunner
      config={config}
      timeline={experiment}
      components={{ RandomDotKinematogram, ConfidenceRating }}
      hybridParticipant={{ id: 0 }}
    />
  );
}

export const simulationConfig = {
  seed: 42,
  participants: Array.from({ length: 200 }, (_, i) => ({ id: i })),
};
