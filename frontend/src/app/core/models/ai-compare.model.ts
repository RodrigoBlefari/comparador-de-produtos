export interface AiCompareProductLight {
  id: string;
  name: string;
  category: string;
  bestOffer?: { storeName: string; url: string; price: number; currency: string };
}

export interface AiAttributeFinding {
  key: string;
  label: string;
  insight: string;
  winnerProductId?: string;
}

export interface AiCompareReport {
  category: string;
  products: { id: string; name: string; pros?: string[]; cons?: string[]; score?: number }[];
  attributeFindings: AiAttributeFinding[];
  summary: { commentary: string; verdict: string };
}

export interface AiCompareResponse {
  createdAt: string;
  products: AiCompareProductLight[];
  report: AiCompareReport;
}

