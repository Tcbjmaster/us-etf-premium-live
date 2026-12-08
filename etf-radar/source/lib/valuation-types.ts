export type ValuationSymbol = 'SPX' | 'NDX';

export type PeObservation = {
  date: string;
  value: number;
};

export type PeSource = { name: string; url: string };

/** Each track contains only observations with matching earnings and index methodology. */
export type PeTrack = {
  id: string;
  basis: string;
  history: PeObservation[];
  sources: PeSource[];
  notes: string[];
  comparison?: 'regular' | 'snapshots';
  frequency?: 'daily' | 'monthly' | 'quarterly';
  /** A separately sourced observation, shown without ranking against this track. */
  reference?: PeObservation & { basis: string; source: PeSource };
  embedUrl?: string;
};

export type IndexValuation = {
  symbol: ValuationSymbol;
  fetchedAt: string;
  trailing: PeTrack;
  /** Day-level constituent TTM observations kept separate from the long-history methodology. */
  dailyTrailing?: PeTrack;
  forward: PeTrack;
  warnings: string[];
  stale?: boolean;
};
