export type AttributeType = 'number' | 'string' | 'boolean' | 'enum';
export type BetterDirection = 'higher' | 'lower' | 'target';

export interface AttributeDef {
  key: string;
  label: string;
  type: AttributeType;
  unit?: string;
  better: BetterDirection;
  targetValue?: number;
  weight?: number;
  format?: string;
}

export interface AttributeValue {
  valueNumber?: number;
  valueText?: string;
  unit?: string;
  normalized?: number;
  source?: string;
}

export interface Offer {
  storeName: string;
  url: string;
  price: number;
  currency: string;
  fetchedAt: string;
  availability?: 'in_stock' | 'out_of_stock' | 'unknown';
  sellerRegion?: string;
}

export interface SourceAttribution {
  url: string;
  title?: string;
  snippet?: string;
  fetchedAt: string;
}

export interface ProductAIInfo {
  provider: 'zai' | 'openai' | 'azure' | 'other' | 'mock';
  model: string;
  confidence?: number;
  promptVersion: string;
}

export interface Product {
  id: string;
  name: string;
  category: string;
  query: string;
  brand?: string;
  model?: string;
  description?: string;
  images?: string[];
  tags?: string[];

  attributeDefs?: Record<string, AttributeDef>;
  attributes: Record<string, AttributeValue>;
  offers: Offer[];
  sources: SourceAttribution[];

  createdAt: string;
  updatedAt: string;
  ai: ProductAIInfo;
}
