import { parseEtTimestamp, type NaiveTimestampTimezone } from '../risk';
import type { RawCandle, SymbolId, SymbolProfile } from '../types';

const CORE_SYMBOL_PROFILES: Record<string, SymbolProfile> = {
  SPY: {
    id: 'SPY',
    name: 'SPDR S&P 500 ETF',
    assetClass: 'Index ETF',
    sector: 'Broad Market',
    initialPrice: 594.2,
    annualDrift: 0.1,
    baseVolatility: 0.006,
    tickDecimals: 2,
  },
  QQQ: {
    id: 'QQQ',
    name: 'Invesco QQQ Trust ETF',
    assetClass: 'Index ETF',
    sector: 'Nasdaq 100',
    initialPrice: 511.2,
    annualDrift: 0.16,
    baseVolatility: 0.0085,
    tickDecimals: 2,
  },
  IWM: {
    id: 'IWM',
    name: 'iShares Russell 2000 ETF',
    assetClass: 'Index ETF',
    sector: 'Small Cap',
    initialPrice: 237.4,
    annualDrift: 0.11,
    baseVolatility: 0.0095,
    tickDecimals: 2,
  },
  NVDA: {
    id: 'NVDA',
    name: 'NVIDIA Corp.',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    industry: 'AI & GPU Semis',
    marketCapTier: 'Mega',
    volatilityTier: 'High',
    liquidityTier: 'Core',
    initialPrice: 138.4,
    annualDrift: 0.24,
    baseVolatility: 0.014,
    tickDecimals: 2,
  },
  AAPL: {
    id: 'AAPL',
    name: 'Apple Inc.',
    assetClass: 'Equity',
    sector: 'Technology',
    industry: 'Consumer Hardware',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 229.8,
    annualDrift: 0.14,
    baseVolatility: 0.009,
    tickDecimals: 2,
  },
  MSFT: {
    id: 'MSFT',
    name: 'Microsoft Corp.',
    assetClass: 'Equity',
    sector: 'Technology',
    industry: 'Enterprise Software',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 421.5,
    annualDrift: 0.15,
    baseVolatility: 0.0095,
    tickDecimals: 2,
  },
  AMZN: {
    id: 'AMZN',
    name: 'Amazon.com Inc.',
    assetClass: 'Equity',
    sector: 'Consumer Disc.',
    industry: 'E-Commerce & Cloud',
    marketCapTier: 'Mega',
    volatilityTier: 'Moderate',
    liquidityTier: 'Core',
    initialPrice: 207.9,
    annualDrift: 0.16,
    baseVolatility: 0.011,
    tickDecimals: 2,
  },
  GOOGL: {
    id: 'GOOGL',
    name: 'Alphabet Inc.',
    assetClass: 'Equity',
    sector: 'Comm. Services',
    industry: 'Digital Media & Search',
    marketCapTier: 'Mega',
    volatilityTier: 'Moderate',
    liquidityTier: 'Core',
    initialPrice: 171.6,
    annualDrift: 0.14,
    baseVolatility: 0.0105,
    tickDecimals: 2,
  },
  META: {
    id: 'META',
    name: 'Meta Platforms Inc.',
    assetClass: 'Equity',
    sector: 'Comm. Services',
    industry: 'Social Media',
    marketCapTier: 'Mega',
    volatilityTier: 'High',
    liquidityTier: 'Core',
    initialPrice: 572.4,
    annualDrift: 0.18,
    baseVolatility: 0.0125,
    tickDecimals: 2,
  },
  TSLA: {
    id: 'TSLA',
    name: 'Tesla Inc.',
    assetClass: 'Equity',
    sector: 'Consumer / EV',
    industry: 'Automotive & EV',
    marketCapTier: 'Mega',
    volatilityTier: 'High',
    liquidityTier: 'Core',
    initialPrice: 318.6,
    annualDrift: 0.18,
    baseVolatility: 0.019,
    tickDecimals: 2,
  },
  AMD: {
    id: 'AMD',
    name: 'Advanced Micro Devices',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    industry: 'CPUs & Accelerators',
    marketCapTier: 'Large',
    volatilityTier: 'High',
    liquidityTier: 'Core',
    initialPrice: 141.2,
    annualDrift: 0.19,
    baseVolatility: 0.0155,
    tickDecimals: 2,
  },
  AVGO: {
    id: 'AVGO',
    name: 'Broadcom Inc.',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    industry: 'Networking Silicon',
    marketCapTier: 'Mega',
    volatilityTier: 'High',
    liquidityTier: 'Core',
    initialPrice: 168.5,
    annualDrift: 0.2,
    baseVolatility: 0.013,
    tickDecimals: 2,
  },
  JPM: {
    id: 'JPM',
    name: 'JPMorgan Chase & Co.',
    assetClass: 'Equity',
    sector: 'Financials',
    industry: 'Money-Center Banking',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 242.8,
    annualDrift: 0.11,
    baseVolatility: 0.0085,
    tickDecimals: 2,
  },
  GS: {
    id: 'GS',
    name: 'Goldman Sachs Group',
    assetClass: 'Equity',
    sector: 'Financials',
    industry: 'Investment Banking',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Core',
    initialPrice: 586.4,
    annualDrift: 0.12,
    baseVolatility: 0.01,
    tickDecimals: 2,
  },
  LLY: {
    id: 'LLY',
    name: 'Eli Lilly & Co.',
    assetClass: 'Equity',
    sector: 'Healthcare',
    industry: 'Pharmaceuticals',
    marketCapTier: 'Mega',
    volatilityTier: 'Moderate',
    liquidityTier: 'Core',
    initialPrice: 804.2,
    annualDrift: 0.17,
    baseVolatility: 0.0115,
    tickDecimals: 2,
  },
  XOM: {
    id: 'XOM',
    name: 'Exxon Mobil Corp.',
    assetClass: 'Equity',
    sector: 'Energy',
    industry: 'Integrated Oil & Gas',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 118.4,
    annualDrift: 0.08,
    baseVolatility: 0.009,
    tickDecimals: 2,
  },
  CAT: {
    id: 'CAT',
    name: 'Caterpillar Inc.',
    assetClass: 'Equity',
    sector: 'Industrials',
    industry: 'Heavy Machinery',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Core',
    initialPrice: 392.5,
    annualDrift: 0.12,
    baseVolatility: 0.01,
    tickDecimals: 2,
  },
  COST: {
    id: 'COST',
    name: 'Costco Wholesale Corp.',
    assetClass: 'Equity',
    sector: 'Consumer Staples',
    industry: 'Warehouse Retail',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 924.1,
    annualDrift: 0.13,
    baseVolatility: 0.008,
    tickDecimals: 2,
  },
  XLF: {
    id: 'XLF',
    name: 'Financial Select Sector SPDR',
    assetClass: 'Sector ETF',
    sector: 'Financials ETF',
    industry: 'Sector Benchmark',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 49.8,
    annualDrift: 0.09,
    baseVolatility: 0.007,
    tickDecimals: 2,
  },
  XLE: {
    id: 'XLE',
    name: 'Energy Select Sector SPDR',
    assetClass: 'Sector ETF',
    sector: 'Energy ETF',
    industry: 'Sector Benchmark',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 94.6,
    annualDrift: 0.07,
    baseVolatility: 0.0085,
    tickDecimals: 2,
  },
};

/**
 * Diversified 35 additional US equities paired with the 15 core equities (= 50 US equities total).
 * Intentionally spans all major equity sectors, Mega/Large/Mid market caps, and Low/Moderate/High
 * volatility and liquidity profiles—avoiding selection bias toward top-volume momentum leaders.
 */
const DIVERSIFIED_RESEARCH_EQUITY_ADDITIONS: Record<string, SymbolProfile> = {
  TXN: {
    id: 'TXN',
    name: 'Texas Instruments Inc.',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    industry: 'Analog Semis',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Standard',
    initialPrice: 198.4,
    annualDrift: 0.1,
    baseVolatility: 0.0095,
    tickDecimals: 2,
  },
  ORCL: {
    id: 'ORCL',
    name: 'Oracle Corp.',
    assetClass: 'Equity',
    sector: 'Technology',
    industry: 'Enterprise Cloud',
    marketCapTier: 'Mega',
    volatilityTier: 'Moderate',
    liquidityTier: 'Core',
    initialPrice: 184.2,
    annualDrift: 0.14,
    baseVolatility: 0.0105,
    tickDecimals: 2,
  },
  PANW: {
    id: 'PANW',
    name: 'Palo Alto Networks',
    assetClass: 'Equity',
    sector: 'Technology',
    industry: 'Cybersecurity',
    marketCapTier: 'Large',
    volatilityTier: 'High',
    liquidityTier: 'Standard',
    initialPrice: 382.6,
    annualDrift: 0.15,
    baseVolatility: 0.0125,
    tickDecimals: 2,
  },
  MSI: {
    id: 'MSI',
    name: 'Motorola Solutions Inc.',
    assetClass: 'Equity',
    sector: 'Technology',
    industry: 'Public Safety Comms',
    marketCapTier: 'Mid',
    volatilityTier: 'Low',
    liquidityTier: 'Selective',
    initialPrice: 468.5,
    annualDrift: 0.12,
    baseVolatility: 0.0078,
    tickDecimals: 2,
  },
  TMUS: {
    id: 'TMUS',
    name: 'T-Mobile US Inc.',
    assetClass: 'Equity',
    sector: 'Comm. Services',
    industry: 'Wireless Telecom',
    marketCapTier: 'Large',
    volatilityTier: 'Low',
    liquidityTier: 'Standard',
    initialPrice: 234.8,
    annualDrift: 0.12,
    baseVolatility: 0.0075,
    tickDecimals: 2,
  },
  VZ: {
    id: 'VZ',
    name: 'Verizon Communications',
    assetClass: 'Equity',
    sector: 'Comm. Services',
    industry: 'Integrated Telecom',
    marketCapTier: 'Large',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 41.8,
    annualDrift: 0.06,
    baseVolatility: 0.0068,
    tickDecimals: 2,
  },
  V: {
    id: 'V',
    name: 'Visa Inc.',
    assetClass: 'Equity',
    sector: 'Financials',
    industry: 'Payment Networks',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 312.4,
    annualDrift: 0.11,
    baseVolatility: 0.0075,
    tickDecimals: 2,
  },
  PGR: {
    id: 'PGR',
    name: 'Progressive Corp.',
    assetClass: 'Equity',
    sector: 'Financials',
    industry: 'P&C Insurance',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Standard',
    initialPrice: 254.6,
    annualDrift: 0.12,
    baseVolatility: 0.0092,
    tickDecimals: 2,
  },
  CB: {
    id: 'CB',
    name: 'Chubb Ltd.',
    assetClass: 'Equity',
    sector: 'Financials',
    industry: 'Commercial Insurance',
    marketCapTier: 'Large',
    volatilityTier: 'Low',
    liquidityTier: 'Selective',
    initialPrice: 282.4,
    annualDrift: 0.09,
    baseVolatility: 0.0074,
    tickDecimals: 2,
  },
  SCHW: {
    id: 'SCHW',
    name: 'Charles Schwab Corp.',
    assetClass: 'Equity',
    sector: 'Financials',
    industry: 'Brokerage & Wealth',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Standard',
    initialPrice: 78.9,
    annualDrift: 0.1,
    baseVolatility: 0.0112,
    tickDecimals: 2,
  },
  TFC: {
    id: 'TFC',
    name: 'Truist Financial Corp.',
    assetClass: 'Equity',
    sector: 'Financials',
    industry: 'Regional Banking',
    marketCapTier: 'Mid',
    volatilityTier: 'High',
    liquidityTier: 'Standard',
    initialPrice: 45.2,
    annualDrift: 0.08,
    baseVolatility: 0.0128,
    tickDecimals: 2,
  },
  UNH: {
    id: 'UNH',
    name: 'UnitedHealth Group',
    assetClass: 'Equity',
    sector: 'Healthcare',
    industry: 'Managed Care',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 604.5,
    annualDrift: 0.1,
    baseVolatility: 0.0085,
    tickDecimals: 2,
  },
  JNJ: {
    id: 'JNJ',
    name: 'Johnson & Johnson',
    assetClass: 'Equity',
    sector: 'Healthcare',
    industry: 'Diversified Pharma',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 155.4,
    annualDrift: 0.06,
    baseVolatility: 0.0062,
    tickDecimals: 2,
  },
  ISRG: {
    id: 'ISRG',
    name: 'Intuitive Surgical Inc.',
    assetClass: 'Equity',
    sector: 'Healthcare',
    industry: 'Surgical Robotics',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Standard',
    initialPrice: 542.8,
    annualDrift: 0.15,
    baseVolatility: 0.0108,
    tickDecimals: 2,
  },
  VRTX: {
    id: 'VRTX',
    name: 'Vertex Pharmaceuticals',
    assetClass: 'Equity',
    sector: 'Healthcare',
    industry: 'Biotechnology',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Selective',
    initialPrice: 462.1,
    annualDrift: 0.13,
    baseVolatility: 0.0105,
    tickDecimals: 2,
  },
  CVS: {
    id: 'CVS',
    name: 'CVS Health Corp.',
    assetClass: 'Equity',
    sector: 'Healthcare',
    industry: 'Pharmacy & Health Care',
    marketCapTier: 'Mid',
    volatilityTier: 'High',
    liquidityTier: 'Standard',
    initialPrice: 58.6,
    annualDrift: 0.05,
    baseVolatility: 0.0132,
    tickDecimals: 2,
  },
  LMT: {
    id: 'LMT',
    name: 'Lockheed Martin Corp.',
    assetClass: 'Equity',
    sector: 'Industrials',
    industry: 'Aerospace & Defense',
    marketCapTier: 'Large',
    volatilityTier: 'Low',
    liquidityTier: 'Selective',
    initialPrice: 526.4,
    annualDrift: 0.09,
    baseVolatility: 0.0072,
    tickDecimals: 2,
  },
  UNP: {
    id: 'UNP',
    name: 'Union Pacific Corp.',
    assetClass: 'Equity',
    sector: 'Industrials',
    industry: 'Freight Railroads',
    marketCapTier: 'Large',
    volatilityTier: 'Low',
    liquidityTier: 'Standard',
    initialPrice: 238.9,
    annualDrift: 0.09,
    baseVolatility: 0.0082,
    tickDecimals: 2,
  },
  DE: {
    id: 'DE',
    name: 'Deere & Co.',
    assetClass: 'Equity',
    sector: 'Industrials',
    industry: 'Ag & Construction Equip',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Standard',
    initialPrice: 428.5,
    annualDrift: 0.1,
    baseVolatility: 0.0102,
    tickDecimals: 2,
  },
  ODFL: {
    id: 'ODFL',
    name: 'Old Dominion Freight',
    assetClass: 'Equity',
    sector: 'Industrials',
    industry: 'LTL Trucking',
    marketCapTier: 'Mid',
    volatilityTier: 'Moderate',
    liquidityTier: 'Selective',
    initialPrice: 204.3,
    annualDrift: 0.11,
    baseVolatility: 0.0114,
    tickDecimals: 2,
  },
  GE: {
    id: 'GE',
    name: 'GE Aerospace',
    assetClass: 'Equity',
    sector: 'Industrials',
    industry: 'Jet Engines & Defense',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Core',
    initialPrice: 179.4,
    annualDrift: 0.15,
    baseVolatility: 0.0115,
    tickDecimals: 2,
  },
  CVX: {
    id: 'CVX',
    name: 'Chevron Corp.',
    assetClass: 'Equity',
    sector: 'Energy',
    industry: 'Integrated Oil & Gas',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 158.2,
    annualDrift: 0.07,
    baseVolatility: 0.0086,
    tickDecimals: 2,
  },
  SLB: {
    id: 'SLB',
    name: 'SLB Ltd.',
    assetClass: 'Equity',
    sector: 'Energy',
    industry: 'Oilfield Services',
    marketCapTier: 'Mid',
    volatilityTier: 'High',
    liquidityTier: 'Standard',
    initialPrice: 43.4,
    annualDrift: 0.08,
    baseVolatility: 0.0138,
    tickDecimals: 2,
  },
  LIN: {
    id: 'LIN',
    name: 'Linde plc',
    assetClass: 'Equity',
    sector: 'Materials',
    industry: 'Industrial Gases',
    marketCapTier: 'Large',
    volatilityTier: 'Low',
    liquidityTier: 'Selective',
    initialPrice: 454.8,
    annualDrift: 0.1,
    baseVolatility: 0.0072,
    tickDecimals: 2,
  },
  FCX: {
    id: 'FCX',
    name: 'Freeport-McMoRan Inc.',
    assetClass: 'Equity',
    sector: 'Materials',
    industry: 'Copper & Metals Mining',
    marketCapTier: 'Mid',
    volatilityTier: 'High',
    liquidityTier: 'Standard',
    initialPrice: 44.6,
    annualDrift: 0.11,
    baseVolatility: 0.0152,
    tickDecimals: 2,
  },
  NUE: {
    id: 'NUE',
    name: 'Nucor Corp.',
    assetClass: 'Equity',
    sector: 'Materials',
    industry: 'Domestic Steel',
    marketCapTier: 'Mid',
    volatilityTier: 'High',
    liquidityTier: 'Selective',
    initialPrice: 146.2,
    annualDrift: 0.09,
    baseVolatility: 0.0136,
    tickDecimals: 2,
  },
  PG: {
    id: 'PG',
    name: 'Procter & Gamble Co.',
    assetClass: 'Equity',
    sector: 'Consumer Staples',
    industry: 'Household Products',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 169.4,
    annualDrift: 0.07,
    baseVolatility: 0.0058,
    tickDecimals: 2,
  },
  KO: {
    id: 'KO',
    name: 'Coca-Cola Co.',
    assetClass: 'Equity',
    sector: 'Consumer Staples',
    industry: 'Beverages',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Core',
    initialPrice: 64.2,
    annualDrift: 0.07,
    baseVolatility: 0.006,
    tickDecimals: 2,
  },
  KR: {
    id: 'KR',
    name: 'Kroger Co.',
    assetClass: 'Equity',
    sector: 'Consumer Staples',
    industry: 'Grocery Retail',
    marketCapTier: 'Mid',
    volatilityTier: 'Low',
    liquidityTier: 'Selective',
    initialPrice: 59.8,
    annualDrift: 0.08,
    baseVolatility: 0.0084,
    tickDecimals: 2,
  },
  HD: {
    id: 'HD',
    name: 'Home Depot Inc.',
    assetClass: 'Equity',
    sector: 'Consumer Disc.',
    industry: 'Home Improvement',
    marketCapTier: 'Mega',
    volatilityTier: 'Moderate',
    liquidityTier: 'Core',
    initialPrice: 406.5,
    annualDrift: 0.1,
    baseVolatility: 0.0088,
    tickDecimals: 2,
  },
  MCD: {
    id: 'MCD',
    name: "McDonald's Corp.",
    assetClass: 'Equity',
    sector: 'Consumer Disc.',
    industry: 'Restaurants',
    marketCapTier: 'Mega',
    volatilityTier: 'Low',
    liquidityTier: 'Standard',
    initialPrice: 294.7,
    annualDrift: 0.08,
    baseVolatility: 0.0068,
    tickDecimals: 2,
  },
  DHI: {
    id: 'DHI',
    name: 'D.R. Horton Inc.',
    assetClass: 'Equity',
    sector: 'Consumer Disc.',
    industry: 'Homebuilders',
    marketCapTier: 'Mid',
    volatilityTier: 'High',
    liquidityTier: 'Standard',
    initialPrice: 164.8,
    annualDrift: 0.12,
    baseVolatility: 0.0138,
    tickDecimals: 2,
  },
  NEE: {
    id: 'NEE',
    name: 'NextEra Energy Inc.',
    assetClass: 'Equity',
    sector: 'Utilities',
    industry: 'Regulated & Clean Power',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Standard',
    initialPrice: 76.4,
    annualDrift: 0.08,
    baseVolatility: 0.0094,
    tickDecimals: 2,
  },
  DUK: {
    id: 'DUK',
    name: 'Duke Energy Corp.',
    assetClass: 'Equity',
    sector: 'Utilities',
    industry: 'Electric Utility',
    marketCapTier: 'Large',
    volatilityTier: 'Low',
    liquidityTier: 'Selective',
    initialPrice: 112.6,
    annualDrift: 0.06,
    baseVolatility: 0.0066,
    tickDecimals: 2,
  },
  PLD: {
    id: 'PLD',
    name: 'Prologis Inc.',
    assetClass: 'Equity',
    sector: 'Real Estate',
    industry: 'Industrial REIT',
    marketCapTier: 'Large',
    volatilityTier: 'Moderate',
    liquidityTier: 'Selective',
    initialPrice: 116.8,
    annualDrift: 0.08,
    baseVolatility: 0.0096,
    tickDecimals: 2,
  },
};

const EXTENDED_KNOWN_PROFILES: Record<string, SymbolProfile> = {
  PLTR: {
    id: 'PLTR',
    name: 'Palantir Technologies',
    assetClass: 'Equity',
    sector: 'AI Software',
    initialPrice: 64.8,
    annualDrift: 0.22,
    baseVolatility: 0.0175,
    tickDecimals: 2,
  },
  COIN: {
    id: 'COIN',
    name: 'Coinbase Global Inc.',
    assetClass: 'Equity',
    sector: 'Fintech / Crypto',
    initialPrice: 298.4,
    annualDrift: 0.2,
    baseVolatility: 0.022,
    tickDecimals: 2,
  },
  ARM: {
    id: 'ARM',
    name: 'Arm Holdings plc',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    initialPrice: 139.8,
    annualDrift: 0.18,
    baseVolatility: 0.0165,
    tickDecimals: 2,
  },
  NFLX: {
    id: 'NFLX',
    name: 'Netflix Inc.',
    assetClass: 'Equity',
    sector: 'Comm. Services',
    initialPrice: 878.5,
    annualDrift: 0.16,
    baseVolatility: 0.012,
    tickDecimals: 2,
  },
  ORCL: {
    id: 'ORCL',
    name: 'Oracle Corp.',
    assetClass: 'Equity',
    sector: 'Enterprise Cloud',
    initialPrice: 184.2,
    annualDrift: 0.14,
    baseVolatility: 0.0105,
    tickDecimals: 2,
  },
  UBER: {
    id: 'UBER',
    name: 'Uber Technologies Inc.',
    assetClass: 'Equity',
    sector: 'Mobility / Tech',
    initialPrice: 72.4,
    annualDrift: 0.15,
    baseVolatility: 0.013,
    tickDecimals: 2,
  },
  MRVL: {
    id: 'MRVL',
    name: 'Marvell Technology Inc.',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    initialPrice: 95.3,
    annualDrift: 0.17,
    baseVolatility: 0.015,
    tickDecimals: 2,
  },
  CRWD: {
    id: 'CRWD',
    name: 'CrowdStrike Holdings',
    assetClass: 'Equity',
    sector: 'Cybersecurity',
    initialPrice: 356.2,
    annualDrift: 0.17,
    baseVolatility: 0.0135,
    tickDecimals: 2,
  },
  PANW: {
    id: 'PANW',
    name: 'Palo Alto Networks',
    assetClass: 'Equity',
    sector: 'Cybersecurity',
    initialPrice: 382.6,
    annualDrift: 0.15,
    baseVolatility: 0.012,
    tickDecimals: 2,
  },
  ANET: {
    id: 'ANET',
    name: 'Arista Networks Inc.',
    assetClass: 'Equity',
    sector: 'AI Networking',
    initialPrice: 406.9,
    annualDrift: 0.18,
    baseVolatility: 0.014,
    tickDecimals: 2,
  },
  MU: {
    id: 'MU',
    name: 'Micron Technology Inc.',
    assetClass: 'Equity',
    sector: 'Memory / Semis',
    initialPrice: 102.7,
    annualDrift: 0.14,
    baseVolatility: 0.0155,
    tickDecimals: 2,
  },
  UNH: {
    id: 'UNH',
    name: 'UnitedHealth Group',
    assetClass: 'Equity',
    sector: 'Healthcare',
    initialPrice: 604.5,
    annualDrift: 0.1,
    baseVolatility: 0.0085,
    tickDecimals: 2,
  },
  V: {
    id: 'V',
    name: 'Visa Inc.',
    assetClass: 'Equity',
    sector: 'Payments',
    initialPrice: 312.4,
    annualDrift: 0.11,
    baseVolatility: 0.0075,
    tickDecimals: 2,
  },
  XLV: {
    id: 'XLV',
    name: 'Health Care Select Sector SPDR',
    assetClass: 'Sector ETF',
    sector: 'Healthcare ETF',
    initialPrice: 147.8,
    annualDrift: 0.08,
    baseVolatility: 0.0065,
    tickDecimals: 2,
  },
  XLK: {
    id: 'XLK',
    name: 'Technology Select Sector SPDR',
    assetClass: 'Sector ETF',
    sector: 'Technology ETF',
    initialPrice: 234.6,
    annualDrift: 0.15,
    baseVolatility: 0.009,
    tickDecimals: 2,
  },
};

export const RESEARCH_EQUITY_PROFILES: Record<SymbolId, SymbolProfile> = {
  ...Object.fromEntries(
    Object.entries(CORE_SYMBOL_PROFILES).filter(([, p]) => p.assetClass === 'Equity')
  ),
  ...DIVERSIFIED_RESEARCH_EQUITY_ADDITIONS,
};

export const RESEARCH_EQUITY_LIST: SymbolProfile[] = Object.values(RESEARCH_EQUITY_PROFILES);

export const RESEARCH_EQUITY_IDS: SymbolId[] = RESEARCH_EQUITY_LIST.map((p) => p.id);

export const RESEARCH_UNIVERSE_IDS: SymbolId[] = Array.from(
  new Set([...Object.keys(CORE_SYMBOL_PROFILES), ...RESEARCH_EQUITY_IDS])
);

export const SYMBOL_PROFILES: Record<SymbolId, SymbolProfile> = CORE_SYMBOL_PROFILES;

export const SYMBOL_LIST: SymbolProfile[] = Object.values(CORE_SYMBOL_PROFILES);

export const CORE_SYMBOL_IDS: SymbolId[] = SYMBOL_LIST.map((p) => p.id);

const TICKER_FORMAT_REGEX = /^[A-Z]{1,5}$/;

export function normalizeUsTicker(raw: string): SymbolId | null {
  const clean = String(raw || '').trim().replace(/^\$+/, '').toUpperCase();
  if (!TICKER_FORMAT_REGEX.test(clean)) return null;
  if (clean.length === 5 && /[WRU]$/.test(clean)) return null;
  return clean;
}

export function isValidUsTicker(raw: string): boolean {
  return normalizeUsTicker(raw) !== null;
}

export function resolveSymbolProfile(symbol: SymbolId): SymbolProfile {
  const clean = String(symbol || '').trim().toUpperCase() || 'SPY';
  if (CORE_SYMBOL_PROFILES[clean]) return CORE_SYMBOL_PROFILES[clean];
  if (DIVERSIFIED_RESEARCH_EQUITY_ADDITIONS[clean]) {
    return DIVERSIFIED_RESEARCH_EQUITY_ADDITIONS[clean];
  }
  if (EXTENDED_KNOWN_PROFILES[clean]) return EXTENDED_KNOWN_PROFILES[clean];

  const hash = clean.split('').reduce((acc, ch) => acc * 33 + ch.charCodeAt(0), 17);
  const initialPrice = Number((45 + (hash % 280) + ((hash % 95) / 100)).toFixed(2));
  const baseVolatility = Number((0.009 + ((hash % 9) * 0.0011)).toFixed(4));
  const annualDrift = Number((0.08 + ((hash % 12) * 0.01)).toFixed(2));

  const nonEquityIndexEtfs = new Set([
    'SPY', 'QQQ', 'IWM', 'DIA', 'IBIT', 'FBTC', 'BITO', 'ETHA',
    'GLD', 'SLV', 'GDX', 'USO', 'UNG', 'TLT', 'IEF', 'SHY',
    'HYG', 'LQD', 'EEM', 'EFA', 'UVXY', 'VIXY', 'SQQQ', 'TQQQ',
    'SOXL', 'SOXS',
  ]);
  const inferredAssetClass: SymbolProfile['assetClass'] =
    clean.startsWith('XL') || clean === 'SMH'
      ? 'Sector ETF'
      : nonEquityIndexEtfs.has(clean)
        ? 'Index ETF'
        : 'Equity';

  return {
    id: clean,
    name: inferredAssetClass === 'Equity' ? `${clean} US Equity` : `${clean} ETF`,
    assetClass: inferredAssetClass,
    sector: inferredAssetClass === 'Equity' ? 'Custom / Discovery' : 'ETF Benchmark',
    industry: 'US Listed',
    marketCapTier: 'Large',
    volatilityTier: baseVolatility >= 0.013 ? 'High' : baseVolatility <= 0.0085 ? 'Low' : 'Moderate',
    liquidityTier: 'Standard',
    initialPrice,
    annualDrift,
    baseVolatility,
    tickDecimals: 2,
  };
}

function seededNormal(seed: number): [number, number] {
  const s1 = (seed * 1664525 + 1013904223) >>> 0;
  const s2 = (s1 * 1664525 + 1013904223) >>> 0;
  const u1 = Math.max(1e-7, s1 / 4294967296);
  const u2 = s2 / 4294967296;
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return [z, s2];
}

// 26 regular-session 15m bars (09:30-15:45 ET) + 2 extended-session bars per trading day
function formatBarTimestamp(index: number): {
  timestamp: string;
  isRegularHours: boolean;
  intradayVolScale: number;
  intradayVolumeScale: number;
} {
  const barsPerDay = 28;
  const dayOffset = Math.floor(index / barsPerDay);
  const slotInDay = index % barsPerDay;

  const baseDate = new Date(Date.UTC(2026, 10, 16, 0, 0, 0));
  let tradingDaysAdded = 0;
  while (tradingDaysAdded < dayOffset) {
    baseDate.setUTCDate(baseDate.getUTCDate() + 1);
    const dow = baseDate.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      tradingDaysAdded++;
    }
  }

  const totalMinutes = 9 * 60 + 15 + slotInDay * 15;
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  const isRegularHours = totalMinutes >= 9 * 60 + 30 && totalMinutes < 16 * 60;

  let intradayVolScale = 0.7;
  let intradayVolumeScale = 0.18;
  if (isRegularHours) {
    if (totalMinutes < 10 * 60 + 30) {
      intradayVolScale = 1.25;
      intradayVolumeScale = 1.45;
    } else if (totalMinutes >= 14 * 60 + 30) {
      intradayVolScale = 1.15;
      intradayVolumeScale = 1.3;
    } else {
      intradayVolScale = 0.85;
      intradayVolumeScale = 0.78;
    }
  }

  const month = String(baseDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(baseDate.getUTCDate()).padStart(2, '0');
  return {
    timestamp: `${month}-${day} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    isRegularHours,
    intradayVolScale,
    intradayVolumeScale,
  };
}

function latentDriverPhase(index: number, seed: number): 'trend' | 'revert' | 'volatile' | 'quiet' {
  const phase = (index + (seed % 37)) % 48;
  if (phase < 16) return 'trend';
  if (phase < 28) return 'revert';
  if (phase < 38) return 'volatile';
  return 'quiet';
}

// Regular-session 15m bars per equity trading day (09:30–16:00 ET) used to scale daily profile vol/drift to 15m bars
const BARS_PER_SESSION_15M = 26;
const INTRADAY_VOL_SCALE_15M = 1 / Math.sqrt(BARS_PER_SESSION_15M);

export function generateRawSeries(
  symbol: SymbolId,
  length = 80,
  seedOffset = 101
): { rawCandles: RawCandle[]; nextSeed: number } {
  const profile = resolveSymbolProfile(symbol);
  let seed =
    profile.id.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17) + seedOffset;
  let price = profile.initialPrice;

  const rawCandles: RawCandle[] = [];

  for (let i = 0; i < length; i++) {
    const [z1, s1] = seededNormal(seed);
    const [z2, s2] = seededNormal(s1);
    seed = s2;

    const driver = latentDriverPhase(i, seedOffset);
    let drift = profile.annualDrift / (252 * BARS_PER_SESSION_15M);
    let vol = profile.baseVolatility * INTRADAY_VOL_SCALE_15M;

    if (driver === 'trend') {
      drift += 0.0018 * INTRADAY_VOL_SCALE_15M;
      vol *= 0.85;
    } else if (driver === 'revert') {
      const anchor = profile.initialPrice * (1 + 0.02 * Math.sin(i / 12));
      drift = ((anchor - price) / price) * (0.12 * INTRADAY_VOL_SCALE_15M);
      vol *= 0.9;
    } else if (driver === 'volatile') {
      vol *= 1.65;
    } else {
      drift *= 0.2;
      vol *= 0.6;
    }

    const { timestamp, isRegularHours, intradayVolScale, intradayVolumeScale } =
      formatBarTimestamp(i);
    vol *= intradayVolScale;
    const open = price;
    const ret = drift + vol * z1;
    const close = Math.max(profile.initialPrice * 0.25, open * Math.exp(ret));
    const wickScale = vol * (0.45 + Math.abs(z2) * 0.45);
    const high = Math.max(open, close) * (1 + wickScale);
    const low = Math.max(0.01, Math.min(open, close) * (1 - wickScale));

    const baseVol = profile.assetClass !== 'Equity' ? 540000 : 1200000;
    const volume = Math.round(
      baseVol *
        intradayVolumeScale *
        (0.75 + Math.abs(z1) * 0.75 + (driver === 'volatile' ? 0.5 : 0))
    );

    rawCandles.push({
      index: i,
      timestamp,
      isRegularHours,
      open: Number(open.toFixed(profile.tickDecimals)),
      high: Number(high.toFixed(profile.tickDecimals)),
      low: Number(low.toFixed(profile.tickDecimals)),
      close: Number(close.toFixed(profile.tickDecimals)),
      volume,
    });

    price = close;
  }

  return { rawCandles, nextSeed: seed };
}

export function appendRawCandle(
  symbol: SymbolId,
  existing: RawCandle[],
  seed: number
): { rawCandles: RawCandle[]; nextSeed: number } {
  const profile = resolveSymbolProfile(symbol);
  if (!existing || existing.length === 0) {
    return generateRawSeries(profile.id, 64, seed || 101);
  }
  const last = existing[existing.length - 1];
  const nextIndex = last.index + 1;

  const [z1, s1] = seededNormal(seed);
  const [z2, s2] = seededNormal(s1);
  const driver = latentDriverPhase(nextIndex, seed % 97);

  let drift = profile.annualDrift / (252 * BARS_PER_SESSION_15M);
  let vol = profile.baseVolatility * INTRADAY_VOL_SCALE_15M;

  if (driver === 'trend') {
    drift += 0.0019 * INTRADAY_VOL_SCALE_15M;
    vol *= 0.85;
  } else if (driver === 'revert') {
    const recentMean =
      existing.slice(-20).reduce((sum, c) => sum + c.close, 0) / Math.min(20, existing.length);
    drift = ((recentMean - last.close) / last.close) * (0.14 * INTRADAY_VOL_SCALE_15M);
    vol *= 0.9;
  } else if (driver === 'volatile') {
    vol *= 1.65;
  } else {
    drift *= 0.15;
    vol *= 0.65;
  }

  const { timestamp, isRegularHours, intradayVolScale, intradayVolumeScale } =
    formatBarTimestamp(nextIndex);
  vol *= intradayVolScale;
  const open = last.close;
  const ret = drift + vol * z1;
  const close = Math.max(profile.initialPrice * 0.25, open * Math.exp(ret));
  const wickScale = vol * (0.45 + Math.abs(z2) * 0.45);
  const high = Math.max(open, close) * (1 + wickScale);
  const low = Math.max(0.01, Math.min(open, close) * (1 - wickScale));

  const baseVol = profile.assetClass !== 'Equity' ? 540000 : 1200000;
  const volume = Math.round(
    baseVol *
      intradayVolumeScale *
      (0.75 + Math.abs(z1) * 0.75 + (driver === 'volatile' ? 0.5 : 0))
  );

  const nextBar: RawCandle = {
    index: nextIndex,
    timestamp,
    isRegularHours,
    open: Number(open.toFixed(profile.tickDecimals)),
    high: Number(high.toFixed(profile.tickDecimals)),
    low: Number(low.toFixed(profile.tickDecimals)),
    close: Number(close.toFixed(profile.tickDecimals)),
    volume,
  };

  return {
    rawCandles: [...existing, nextBar],
    nextSeed: s2,
  };
}

export interface ParsedCsvDataset {
  rawCandles: RawCandle[];
  fingerprint: string;
}

export interface CsvImportOptions {
  sourceTimezone?: NaiveTimestampTimezone;
}

export function parseHistoricalOhlcvCsv(
  csvText: string,
  sourceName: string,
  options?: CsvImportOptions
): ParsedCsvDataset {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 60) {
    throw new Error('CSV must include a header row and at least 60 OHLCV bars for walk-forward testing.');
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const findCol = (aliases: string[]) =>
    headers.findIndex((h) => aliases.some((a) => h === a || h.includes(a)));

  const dateCol = findCol(['date', 'time', 'timestamp']);
  const openCol = findCol(['open']);
  const highCol = findCol(['high']);
  const lowCol = findCol(['low']);
  const closeCol = findCol(['adj close', 'close']);
  const volCol = findCol(['volume', 'vol']);

  if (dateCol === -1 || openCol === -1 || highCol === -1 || lowCol === -1 || closeCol === -1) {
    throw new Error('CSV header must contain Date/Timestamp, Open, High, Low, and Close columns.');
  }

  const rawCandles: RawCandle[] = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',').map((p) => p.trim());
    const open = Number(parts[openCol]);
    const high = Number(parts[highCol]);
    const low = Number(parts[lowCol]);
    const close = Number(parts[closeCol]);
    const volume = volCol >= 0 ? Math.max(1000, Math.round(Number(parts[volCol]) || 500000)) : 500000;
    const rawDate = parts[dateCol] || `bar-${i}`;

    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      close <= 0
    ) {
      continue;
    }

    const parsedTs = parseEtTimestamp(rawDate, {
      assumeNaiveTimezone: options?.sourceTimezone,
    });
    const hasTimeComponent = /\d{2}:\d{2}/.test(rawDate);
    if (!parsedTs && hasTimeComponent) {
      throw new Error(
        `Timestamp "${rawDate}" has no timezone marker. Use explicit UTC/offset ISO (e.g. "2026-09-30T13:30:00Z"), ET feed format ("09-30 09:30"), or specify sourceTimezone.`
      );
    }

    const isRegularHours = parsedTs
      ? parsedTs.minutesEt >= 9 * 60 + 30 && parsedTs.minutesEt < 16 * 60
      : true;

    rawCandles.push({
      index: rawCandles.length,
      timestamp: parsedTs ? parsedTs.normalizedEt : rawDate.slice(0, 16),
      isRegularHours,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volume,
    });
  }

  if (rawCandles.length < 60) {
    throw new Error('Fewer than 60 valid numeric OHLCV rows were parsed from CSV.');
  }

  const cleanName = sourceName.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18) || 'custom';
  const fingerprint = `csv-${cleanName}-${rawCandles.length}b-${rawCandles[0].close.toFixed(0)}-${rawCandles[rawCandles.length - 1].close.toFixed(0)}`;

  return { rawCandles, fingerprint };
}

export type SampleScenarioId = 'sideways-chop' | 'tech-rally' | 'vol-selloff';

export function generateSampleScenarioSeries(
  scenario: SampleScenarioId,
  symbol: SymbolId,
  bars = 240
): ParsedCsvDataset {
  const profile = resolveSymbolProfile(symbol);
  let seed =
    profile.id.split('').reduce((acc, ch) => acc * 37 + ch.charCodeAt(0), 29) +
    scenario.length * 131;
  let price = profile.initialPrice;
  const rawCandles: RawCandle[] = [];

  for (let i = 0; i < bars; i++) {
    const [z1, s1] = seededNormal(seed);
    const [z2, s2] = seededNormal(s1);
    seed = s2;

    let drift = 0;
    let vol = profile.baseVolatility;

    if (scenario === 'sideways-chop') {
      const anchor = profile.initialPrice * (1 + 0.025 * Math.sin(i / 8));
      drift = ((anchor - price) / price) * 0.16;
      vol *= 0.85;
    } else if (scenario === 'tech-rally') {
      drift = 0.0014 + 0.0005 * Math.sin(i / 18);
      vol *= 0.95;
    } else {
      // Volatility selloff followed by partial recovery
      if (i < bars * 0.45) {
        drift = -0.0018;
        vol *= 1.85;
      } else {
        drift = 0.0012;
        vol *= 1.3;
      }
    }

    const { timestamp, isRegularHours, intradayVolScale, intradayVolumeScale } =
      formatBarTimestamp(i);
    vol *= intradayVolScale;
    const open = price;
    const close = Math.max(profile.initialPrice * 0.3, open * Math.exp(drift + vol * z1));
    const wick = vol * (0.45 + Math.abs(z2) * 0.45);
    const high = Math.max(open, close) * (1 + wick);
    const low = Math.max(0.01, Math.min(open, close) * (1 - wick));
    const baseVol = profile.assetClass !== 'Equity' ? 560000 : 1250000;
    const volume = Math.round(
      baseVol * intradayVolumeScale * (0.8 + Math.abs(z1) * 0.7)
    );

    rawCandles.push({
      index: i,
      timestamp,
      isRegularHours,
      open: Number(open.toFixed(profile.tickDecimals)),
      high: Number(high.toFixed(profile.tickDecimals)),
      low: Number(low.toFixed(profile.tickDecimals)),
      close: Number(close.toFixed(profile.tickDecimals)),
      volume,
    });
    price = close;
  }

  return {
    rawCandles,
    fingerprint: `sample-${scenario}-${symbol.toLowerCase()}-${bars}b`,
  };
}

