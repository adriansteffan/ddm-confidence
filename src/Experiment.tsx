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
import { setBlockBanner } from './BlockBanner';

const config: ExperimentConfig = { showProgressBar: false, theme: 'dark' as const };

const COHERENCES = getParam('coherences', [0.1, 0.2, 0.4], 'json', 'Coherence levels (must be exactly 3 values for now)') as number[];
const MAIN_RDK_DURATION = 0;
const PRACTICE_RDK_TIMEOUT = getParam('practiceRdkTimeout', 5000, 'number', 'Max RDK response time in practice block 1 (ms)');
const CONFIDENCE_TIMEOUT = getParam('confTimeout', 5000, 'number', 'Max confidence rating time (ms)');
const SPEED_RT_THRESHOLD = getParam('speedThreshold', 1500, 'number', 'RT threshold (ms) above which speed-block trials get "Too Slow" feedback');
const FEEDBACK_DURATION = 1000;

const NBLOCKS = getParam('nblocks', 4, 'number', 'Number of main experiment blocks (must be even)');
const NTRIALS_PER_BLOCK = getParam('trialsPerBlock', 60, 'number', 'Trials per block (must be a multiple of 6)');

const NPRACTICE1 = getParam('npractice1', 20, 'number', 'Trials per practice 1 batch (must be even)');
const NPRACTICE2 = getParam('npractice2', 18, 'number', 'Trials in practice 2 (must be a multiple of 6)');
const PRACTICE1_COHERENCE = 0.5;
const PRACTICE1_ACCURACY_THRESHOLD = 0.85;

const startWithSpeed = getParam('startWithSpeed', uniform(0, 1) < 0.5, 'boolean', 'Whether the first block is speed (true) or accuracy (false)', 'random');

type Condition = 'speed' | 'accuracy';

const commonRdkProps: Partial<RDKProps> = {
  validKeys: [KEY_LEFT, KEY_RIGHT],
  dotCount: NDOTS,
  speed: DOTSPEED,
  dotRadius: 3,
  dotLifetime: DOTLIFETIME,
  apertureShape: 'circle',
  apertureWidth: 500,
  apertureHeight: 500,
  noiseMovement: NOISE_MOVEMENT,
  showFixation: true,
  showBorder: true,
  borderColor: 'white',
  backgroundColor: '#21294b',
  responseHint: `Press ${keyLabel(KEY_LEFT)} or ${keyLabel(KEY_RIGHT)} to respond`,
};

const CONDITION_CONFIG = {
  speed: {
    heading: 'Make a Fast Decision',
    bannerLabel: 'Speed Block',
    description: (
      <>
        <span className='font-bold'>Speed block:</span> Respond as quickly as possible while still
        trying to judge the dot motion direction accurately. You have 1.5 seconds to respond. You'll
        receive feedback if you respond too slowly.
      </>
    ),
  },
  accuracy: {
    heading: 'Make an Accurate Decision',
    bannerLabel: 'Accuracy Block',
    description: (
      <>
        <span className='font-bold'>Accuracy block:</span> Prioritize making the correct decision
        about dot motion direction. You'll receive feedback only when your response is incorrect.
      </>
    ),
  },
} as const;

const INCORRECT_MESSAGE = { content: 'Direction decision: \nIncorrect', duration: FEEDBACK_DURATION } as const;
const TOO_SLOW_MESSAGE = { content: 'Too Slow', duration: FEEDBACK_DURATION } as const;

// --- Simulators ---

const CONDITION_PARAMS: Record<string, { boundary: number; noise: number; confidenceBias: number }> = {
  // Tuned using agentic loop, let's see if we want to replace this at some point
  speed: { boundary: 0.45, noise: 0.025, confidenceBias: -10 },
  accuracy: { boundary: 0.8, noise: 0.018, confidenceBias: 10 },
};
const DEFAULT_PARAMS = { boundary: 0.6, noise: 0.02, confidenceBias: 0 };

const rdkRespond = (trialProps: any, participant: any) => {
  const params = CONDITION_PARAMS[trialProps.condition] ?? DEFAULT_PARAMS;
  const DDM_TIME_LIMIT = 8000;

  const ddm = simulateDDMTrial({
    driftRate: { type: 'normal', mean: 0.008 * (trialProps.coherence ?? 0.5), sd: 0.0015 },
    boundaries: params.boundary,
    startingPoint: 0,
    noiseLevel: params.noise,
    sensoryDelay: { type: 'uniform', min: 150, max: 250 },
    motorDelay: { type: 'uniform', min: 130, max: 210 },
    timeLimit: DDM_TIME_LIMIT,
    stimOffset: DDM_TIME_LIMIT,
    postStimStrategy: { type: 'continue', residualDrift: 0.3, noiseMultiplier: 1.5 },
  });

  // If no boundary was crossed within DDM_TIME_LIMIT, model a guess at the deadline
  // (real participants always end the trial with a response since the live experiment has no timeout).
  let key = mapDDMChoice(ddm.choice, trialProps.validKeys, trialProps.correctResponse);
  let rt = ddm.rt ?? DDM_TIME_LIMIT;
  if (key == null) {
    key = trialProps.validKeys[Math.floor(uniform(0, 2))];
    rt = DDM_TIME_LIMIT;
  }

  // Map 1/RT -> normalized [0, 1] for confidence
  const rtFast = 300;
  const rtSlow = 5500;
  const speed = 1 / rt;
  const normalized = (speed - 1 / rtSlow) / (1 / rtFast - 1 / rtSlow);
  const clamped = Math.max(0, Math.min(1, normalized));
  const lastConf = Math.max(
    0,
    Math.min(100, Math.round(50 + 50 * clamped + params.confidenceBias + uniform(-5, 5))),
  );

  return {
    value: { rt, response: key },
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
        duration: MAIN_RDK_DURATION,
        coherence: trial.coherence,
        direction: trial.direction,
        correctResponse: trial.correctResponse,
        condition: trial.condition,
      } as RDKProps,
      simulators: { respond: rdkRespond },
    },
    // Speed-only: "Too Slow" shown immediately after decision (before confidence rating)
    {
      type: 'IF_BLOCK',
      cond: (data: any[]) => {
        if (trial.condition !== 'speed') return false;
        const prev = data[data.length - 1]?.responseData;
        return prev?.rt != null && prev.rt > SPEED_RT_THRESHOLD;
      },
      timeline: [
        {
          name: `${prefix}_too_slow_${index}`,
          type: 'Text',
          props: {
            centered: true,
            containerClass: DARK_BG_PLAIN_CLASS,
            duration: TOO_SLOW_MESSAGE.duration,
            content: (
              <h2 className='text-3xl font-black text-center text-white whitespace-pre-line'>
                {TOO_SLOW_MESSAGE.content}
              </h2>
            ),
          },
        },
      ],
    },
    {
      type: 'IF_BLOCK',
      cond: (data: any[]) => selectPrevTrialData(data, 'RandomDotKinematogram')?.responseData?.rt !== null,
      timeline: [
        {
          name: `${prefix}_conf_${index}`,
          type: 'ConfidenceRating',
          metadata: meta,
          props: (data: any[]) => {
            const prev = selectPrevTrialData(data, 'RandomDotKinematogram')?.responseData;
            const postMessage =
              trial.condition === 'accuracy' && prev && !prev.correct ? INCORRECT_MESSAGE : undefined;
            return { timeout: CONFIDENCE_TIMEOUT, postMessage };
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
      duration: PRACTICE_RDK_TIMEOUT,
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

const mainTimeline = blockOrder.flatMap((condition, blockIndex) => {
  const cfg = CONDITION_CONFIG[condition];
  return [
    // Clear banner before any break, so the break screen is unmarked
    { type: 'UPDATE_STORE', fun: () => { setBlockBanner(null); return {}; } },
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
    // Set persistent banner for the upcoming block
    { type: 'UPDATE_STORE', fun: () => { setBlockBanner(cfg.bannerLabel); return {}; } },
    // Block instruction (manual advance with space/enter)
    {
      name: `block${blockIndex}_instruction`,
      type: 'Text',
      props: {
        centered: true,
        containerClass: DARK_BG_PLAIN_CLASS,
        allowedKeys: [' ', 'Enter'],
        buttonText: '',
        content: (
          <div className='flex flex-col items-center gap-8 max-w-xl'>
            <h2 className='text-3xl font-bold text-center'>{cfg.heading}</h2>
            <p className='leading-relaxed text-left'>{cfg.description}</p>
            <p className='text-xl text-gray-300'>Press Space to begin the block.</p>
          </div>
        ),
      },
    },
    ...Array.from({ length: Math.ceil(NTRIALS_PER_BLOCK / trialTypes.length) })
      .flatMap(() => [...trialTypes])
      .shuffle()
      .slice(0, NTRIALS_PER_BLOCK)
      .flatMap((trial, i) => generateTrial({ ...trial, condition }, `block${blockIndex}`, i, blockIndex)),
  ];
});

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
          <p>
            Thank you for your interest in our research project. Enclosed you will find information
            about the research project, the conditions of participation and the handling of the
            collected data. Please read everything carefully. If you agree and want to participate
            in the experiment, please confirm by giving your consent below.
          </p>

          <h3 className='text-xl font-bold'>General information about the research project</h3>
          <p>
            This study examines how people make relatively simple decisions about dot motion
            perception. The study will take about 20 minutes in total and will involve images
            presented to you on the screen and questions about the images you see. The images
            consist of dots moving around, some in a coherent direction. No special stress or harm
            is expected as a result of participating in this research project. Participation in the
            study is remunerated at 10&euro; per hour, rounded up to the nearest minute. Even if you
            decide to withdraw from the study, you are still entitled to receive the corresponding
            remuneration for the time spent up to that point, provided that this can be clearly
            demonstrated (see section Voluntary participation).
          </p>

          <h3 className='text-xl font-bold'>Voluntary participation</h3>
          <p>
            Your participation in this research project is voluntary. You can withdraw your consent
            to participate at any time and without giving reasons, without receiving any
            disadvantages. Even if you decide to withdraw from the study, you are still entitled to
            receive the corresponding remuneration for the time spent up to that point, provided
            that this can be clearly demonstrated.
          </p>

          <h3 className='text-xl font-bold'>Participation requirements</h3>
          <p>
            Participation requirements are a minimum age of 18 years and normal or
            corrected-to-normal vision. Those who have already participated in this study are
            excluded from participation.
          </p>

          <h3 className='text-xl font-bold'>Data protection and anonymity</h3>
          <p>
            No personal data (e.g., age, gender) are collected as part of this study. It is
            therefore not possible for us to personally identify you. As a user of Prolific, you
            have entered into a separate{' '}
            <a
              className='underline'
              href='https://participant-help.prolific.co/hc/en-gb/articles/360021786554-Data-Protection-and-Privacy-GDPR'
              target='_blank'
              rel='noreferrer'
            >
              personal data processing agreement with Prolific
            </a>
            . This agreement is independent of your consent related to this study and the personal
            data collected by Prolific will not be made available to the research team of this study
            at any point.
          </p>

          <h3 className='text-xl font-bold'>Use of data</h3>
          <p>
            The results of this study may be published for teaching and research purposes (e.g.
            theses, scientific publications or conference papers). These results will be presented
            in anonymized form, i.e. without the data being able to be connected to a specific
            person. The fully anonymized data of this study will be made available as &quot;open
            data&quot; in an internet-based repository, if applicable. Thus, this study follows the
            recommendations of the German Research Foundation (DFG) for quality assurance with
            regard to verifiability and reproducibility of scientific results, as well as optimal
            data re-use. If you would like to receive information on the scientific results of the
            study after its completion, please send an English-language e-mail to Benjamin Campbell
            (<a className='underline' href='mailto:B.Campbell@campus.lmu.de'>
              B.Campbell@campus.lmu.de
            </a>
            ).
          </p>

          <h3 className='text-xl font-bold'>Legal basis and revocation</h3>
          <p>
            The legal basis for processing the aforementioned personal data is the consent pursuant
            to Art. 6 (1) letter a EU-DSGVO at the end of this document. You have the right to
            revoke the data protection consent at any time. The revocation does not affect the
            lawfulness of the processing carried out on the basis of the consent until the
            revocation. You can request an obligatory deletion of your data at any time - as long as
            you can provide sufficient information that allows us to identify your data. To do so,
            please contact the research project managers. You will not suffer any disadvantages as a
            result of the revocation.
          </p>

          <h3 className='text-xl font-bold'>Research project managers</h3>
          <p>
            If you have any questions about the research project or if you want to exercise your
            right to withdraw your consent, please contact the research project managers:
          </p>
          <p>
            Prof. Dr. Christopher Donkin
            <br />
            Benjamin Campbell
          </p>
          <p>
            Ludwig-Maximilians-Universit&auml;t M&uuml;nchen
            <br />
            Department Psychologie
            <br />
            Lehrstuhl f&uuml;r Computational Modeling in Psychology
            <br />
            Akademiestr. 7
            <br />
            80799 M&uuml;nchen
          </p>
          <p>
            <a className='underline' href='mailto:c.donkin@psy.lmu.de'>
              c.donkin@psy.lmu.de
            </a>
            <br />
            <a className='underline' href='mailto:B.Campbell@campus.lmu.de'>
              B.Campbell@campus.lmu.de
            </a>
          </p>

          <h3 className='text-xl font-bold'>Further contact addresses</h3>
          <p>
            You can also contact the data protection officer of the research institution or the
            competent supervisory authority if you have any data protection concerns in connection
            with this study and/or wish to lodge a complaint.
          </p>
          <p>
            Ludwig-Maximilians-Universit&auml;t M&uuml;nchen
            <br />
            Beh&ouml;rdlicher Datenschutzbeauftragter
            <br />
            Geschwister-Scholl-Platz 1
            <br />
            D-80539 M&uuml;nchen
          </p>
          <p>
            Bayerisches Landesamt f&uuml;r Datenschutzaufsicht
            <br />
            Promenade 27
            <br />
            91522 Ansbach
          </p>

          <p>Date: June 12, 2026</p>

          <p>
            <strong>Declaration of consent.</strong> I hereby certify that I have read and
            understood the participant information described above and that I agree to the
            conditions stated. I agree in accordance with Art. 6 (1) letter a EU-DSGVO. I have been
            informed about my right to revoke my data protection consent.
          </p>
          <p>
            <strong>Declaration of fulfillment inclusion criteria.</strong> I hereby confirm that I
            meet the above conditions for participation (18+ years old, normal or corrected
            eyesight, no color blindness, first-time participation).
          </p>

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

  { type: 'UPDATE_STORE', fun: () => { setBlockBanner(null); return {}; } },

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
  participants: Array.from({ length: 100 }, (_, i) => ({ id: i })),
};
