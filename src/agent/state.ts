import type {
  AgentQuestion,
  AiProvider,
  AnswerValue,
  ApplianceItem,
  ApplianceSwap,
  Bill,
  BillCheck,
  BillExtraction,
  FrameMeasurement,
  JobSheet,
  Language,
  LoadProfile,
  MarketLookupResult,
  QuickBillInput,
  RoofScan,
  Obstacle,
  Quote,
  QuoteAudit,
  Recommendation,
  RuleCheck,
  ScenarioResult,
  ShadingResult,
  Site,
  SolarResource,
  SystemDesign,
} from "@/contracts";

/**
 * Everything the agent knows about one audit. This — not the LLM transcript — is the source of
 * truth, so a run can resume in a new request (and on a different provider) after user answers.
 * Images and API keys are never part of it.
 */
export interface AuditState {
  id: string;
  createdAt: string;
  language: Language;
  provider: AiProvider;
  demoProfile?: string;
  notes?: string;
  quoteText?: string;
  /** Bill basics the user typed; re-applied over anything read from a bill photo. */
  billInput?: QuickBillInput;

  imagesRead: { bill: boolean; appliances: boolean; quote: boolean; roof?: boolean };

  billExtraction?: BillExtraction;
  bill?: Bill;
  billCheck?: BillCheck;
  appliances: ApplianceItem[];
  site: Partial<Site> & { loadSheddingHoursPerDay?: number };
  obstacles: Obstacle[];
  frame?: FrameMeasurement;
  roofScan?: RoofScan;

  solar?: SolarResource;
  shading?: ShadingResult;
  load?: LoadProfile;
  swaps?: ApplianceSwap[];
  rules?: RuleCheck[];
  scenarios?: ScenarioResult[];
  recommendation?: Recommendation;
  design?: SystemDesign;
  installerSizeComparison?: { pvKw: number; tenYearNetPkr: number; paybackYears: number | null };
  jobSheet?: JobSheet;
  quote?: Quote;
  quoteAudit?: QuoteAudit;
  market: MarketLookupResult[];
  /** Design key the automatic marketplace check last ran for (avoids repeating it). */
  marketFor?: string;

  /** Questions asked so far, keyed by id, and answers received. */
  asked: Record<string, AgentQuestion>;
  answers: Record<string, AnswerValue>;
  /** Fields the user explicitly confirmed or set (dotted paths). */
  confirmed: string[];
  /** Results computed after the last fact change are fresh; facts changes reset this. */
  dirty: boolean;
}

export function newState(id: string, createdAt: string, language: Language, provider: AiProvider): AuditState {
  return {
    id,
    createdAt,
    language,
    provider,
    imagesRead: { bill: false, appliances: false, quote: false, roof: false },
    appliances: [],
    site: {},
    obstacles: [],
    market: [],
    asked: {},
    answers: {},
    confirmed: [],
    dirty: true,
  };
}
