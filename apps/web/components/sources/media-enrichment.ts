// Media enrichment connectors & Elia infrastructure threat instances for Admin / CEO / Senior Management.
// Clearly labelled SIMULATION / PROTOTYPE in the UI; API tokens are masked display values only.

export type EnrichmentMethod = "REST API" | "Streaming API" | "Webhook" | "RSS / Atom" | "STIX / Taxii";
export type ConnectorHealth = "connected" | "degraded" | "paused";
export type EvidenceTier = "unverified" | "corroborated" | "confirmed";
export type ThreatSeverity = "critical" | "high" | "medium" | "watch";

export type MediaConnector = {
  id: string;
  name: string;
  provider: string;
  method: EnrichmentMethod;
  endpoint: string;
  apiKeyMasked: string;
  pollInterval: string;
  enabled: boolean;
  health: ConnectorHealth;
  latencyMs: number;
  posts24h: number;
  threatInstancesFound: number;
  evidenceTier: EvidenceTier;
  keywords: string[];
  lastUpdatedBy: string;
};

export type EliaThreatInstance = {
  id: string;
  title: string;
  eliaAsset: string;
  region: string;
  category: "Physical / Sabotage" | "Protest / Permit" | "Subsea / Maritime" | "Cyber / OT" | "Weather / Grid";
  severity: ThreatSeverity;
  evidence: EvidenceTier;
  signalCount: number;
  connectorIds: string[];
  lastSeen: string;
};

export const INITIAL_MEDIA_CONNECTORS: MediaConnector[] = [
  {
    id: "x-api-v2",
    name: "X.com (Twitter) Filtered Stream",
    provider: "x.com",
    method: "Streaming API",
    endpoint: "https://api.x.com/2/tweets/search/stream",
    apiKeyMasked: "x_live_••••••••8f2c",
    pollInterval: "Real-time",
    enabled: true,
    health: "connected",
    latencyMs: 118,
    posts24h: 1840,
    threatInstancesFound: 6,
    evidenceTier: "unverified",
    keywords: ["#Elia", "Drogenbos", "hoogspanning", "Ventilus", "blackoutBXL"],
    lastUpdatedBy: "Admin · CISO",
  },
  {
    id: "telegram-osint",
    name: "Telegram Public Channels",
    provider: "telegram.org",
    method: "Webhook",
    endpoint: "https://ingest.grideye.internal/webhooks/telegram-public",
    apiKeyMasked: "tg_bot_••••••••4a91",
    pollInterval: "Real-time",
    enabled: true,
    health: "connected",
    latencyMs: 164,
    posts24h: 620,
    threatInstancesFound: 5,
    evidenceTier: "unverified",
    keywords: ["centrale gaz", "Drogenbos", "pylone", "Boucle du Hainaut", "substation"],
    lastUpdatedBy: "Admin · Security",
  },
  {
    id: "gdelt-doc-api",
    name: "GDELT 2.0 Global News API",
    provider: "gdeltproject.org",
    method: "REST API",
    endpoint: "https://api.gdeltproject.org/api/v2/doc/doc",
    apiKeyMasked: "public_no_key",
    pollInterval: "15m",
    enabled: true,
    health: "connected",
    latencyMs: 245,
    posts24h: 312,
    threatInstancesFound: 4,
    evidenceTier: "corroborated",
    keywords: ["Elia Group", "Belgian grid", "Nemo Link", "ALEGrO", "subsea cable"],
    lastUpdatedBy: "VP Grid Intel",
  },
  {
    id: "be-press-rss",
    name: "Belgian Tier-1 Press (VRT / RTBF / Bruzz)",
    provider: "belga / rss",
    method: "RSS / Atom",
    endpoint: "https://feeds.grideye.internal/be-press-bundle.xml",
    apiKeyMasked: "rss_tok_••••••••1e0b",
    pollInterval: "5m",
    enabled: true,
    health: "connected",
    latencyMs: 92,
    posts24h: 145,
    threatInstancesFound: 4,
    evidenceTier: "corroborated",
    keywords: ["Elia", "hoogspanningsnet", "Drogenbos", "Ventilus", "Tihange"],
    lastUpdatedBy: "CEO Office",
  },
  {
    id: "reddit-local",
    name: "Reddit Community API (r/brussels, r/belgium)",
    provider: "reddit.com",
    method: "REST API",
    endpoint: "https://oauth.reddit.com/r/brussels+belgium/new",
    apiKeyMasked: "rd_app_••••••••7d3e",
    pollInterval: "2m",
    enabled: true,
    health: "degraded",
    latencyMs: 412,
    posts24h: 285,
    threatInstancesFound: 3,
    evidenceTier: "unverified",
    keywords: ["Ruisbroek", "power outage", "stroompanne", "Drogenbos", "pylons"],
    lastUpdatedBy: "Admin · Ops",
  },
  {
    id: "entsoe-remit",
    name: "ENTSO-E Transparency & REMIT Outages",
    provider: "entsoe.eu",
    method: "REST API",
    endpoint: "https://web-api.tp.entsoe.eu/api",
    apiKeyMasked: "entsoe_••••••••c510",
    pollInterval: "5m",
    enabled: true,
    health: "connected",
    latencyMs: 198,
    posts24h: 48,
    threatInstancesFound: 2,
    evidenceTier: "confirmed",
    keywords: ["10YBE----------2", "Forced Outage", "380kV", "HVDC"],
    lastUpdatedBy: "COO · Grid Ops",
  },
  {
    id: "cert-be-stix",
    name: "CERT.be / National Crisis Centre Feed",
    provider: "ccb.belgium.be",
    method: "STIX / Taxii",
    endpoint: "https://taxii.ccb.belgium.be/collections/critical-infra",
    apiKeyMasked: "ccb_mtls_••••••••2b77",
    pollInterval: "1m",
    enabled: false,
    health: "paused",
    latencyMs: 0,
    posts24h: 0,
    threatInstancesFound: 3,
    evidenceTier: "confirmed",
    keywords: ["SCADA", "OT", "energy-tso", "drone-incursion", "substation"],
    lastUpdatedBy: "Pending CEO Sign-off",
  },
];

export const ELIA_THREAT_INSTANCES: EliaThreatInstance[] = [
  {
    id: "thr-01",
    title: "Coordinated sabotage chatter & transformer bay damage",
    eliaAsset: "Drogenbos TGV (465 MW) · Feeder 5384",
    region: "South Brussels",
    category: "Physical / Sabotage",
    severity: "critical",
    evidence: "confirmed",
    signalCount: 72,
    connectorIds: ["x-api-v2", "telegram-osint", "be-press-rss", "reddit-local", "entsoe-remit"],
    lastSeen: "Live · T+19m",
  },
  {
    id: "thr-02",
    title: "Unauthorized drone sightings along 380 kV gantry",
    eliaAsset: "Doel — Mercator 380 kV Corridor",
    region: "Antwerp / East Flanders",
    category: "Physical / Sabotage",
    severity: "high",
    evidence: "corroborated",
    signalCount: 29,
    connectorIds: ["x-api-v2", "be-press-rss", "cert-be-stix"],
    lastSeen: "1h ago",
  },
  {
    id: "thr-03",
    title: "Subsea cable corridor anchor-drag vessel loitering",
    eliaAsset: "Nemo Link HVDC (1,000 MW · BE–GB)",
    region: "Zeebrugge Offshore",
    category: "Subsea / Maritime",
    severity: "high",
    evidence: "corroborated",
    signalCount: 18,
    connectorIds: ["gdelt-doc-api", "be-press-rss", "entsoe-remit"],
    lastSeen: "2h ago",
  },
  {
    id: "thr-04",
    title: "Organized blockade call targeting construction access roads",
    eliaAsset: "Ventilus 380 kV Backbone Project",
    region: "West Flanders",
    category: "Protest / Permit",
    severity: "high",
    evidence: "corroborated",
    signalCount: 44,
    connectorIds: ["x-api-v2", "telegram-osint", "be-press-rss", "reddit-local"],
    lastSeen: "3h ago",
  },
  {
    id: "thr-05",
    title: "OT/SCADA phishing campaign citing Belgian TSO contractors",
    eliaAsset: "ALEGrO HVDC Converter Station (Lixhe)",
    region: "Liège · BE–DE Border",
    category: "Cyber / OT",
    severity: "high",
    evidence: "unverified",
    signalCount: 14,
    connectorIds: ["x-api-v2", "telegram-osint", "cert-be-stix"],
    lastSeen: "4h ago",
  },
  {
    id: "thr-06",
    title: "Municipal appeal mobilization delaying substation permit",
    eliaAsset: "Boucle du Hainaut 380 kV",
    region: "Hainaut / Wallonia",
    category: "Protest / Permit",
    severity: "medium",
    evidence: "corroborated",
    signalCount: 26,
    connectorIds: ["gdelt-doc-api", "be-press-rss"],
    lastSeen: "6h ago",
  },
  {
    id: "thr-07",
    title: "Copper theft crew alerts near maintenance staging yard",
    eliaAsset: "Gramme — Courcelles 380 kV",
    region: "Namur / Charleroi",
    category: "Physical / Sabotage",
    severity: "medium",
    evidence: "unverified",
    signalCount: 11,
    connectorIds: ["telegram-osint", "reddit-local"],
    lastSeen: "8h ago",
  },
  {
    id: "thr-08",
    title: "Storm surge & icing warning on coastal 380 kV spans",
    eliaAsset: "Stevin — Horta 380 kV Offshore Link",
    region: "North Sea Coast",
    category: "Weather / Grid",
    severity: "medium",
    evidence: "confirmed",
    signalCount: 16,
    connectorIds: ["gdelt-doc-api", "entsoe-remit"],
    lastSeen: "9h ago",
  },
  {
    id: "thr-09",
    title: "Disinformation wave amplifying Brussels winter blackout rumors",
    eliaAsset: "Elia National Control Centre (Brussels)",
    region: "Brussels-Capital",
    category: "Cyber / OT",
    severity: "watch",
    evidence: "unverified",
    signalCount: 53,
    connectorIds: ["x-api-v2", "telegram-osint"],
    lastSeen: "11h ago",
  },
  {
    id: "thr-10",
    title: "Supply-chain strike alert at HV transformer subcontractor",
    eliaAsset: "Princess Elisabeth Island HVDC Modules",
    region: "EU / North Sea",
    category: "Protest / Permit",
    severity: "watch",
    evidence: "corroborated",
    signalCount: 9,
    connectorIds: ["gdelt-doc-api", "cert-be-stix"],
    lastSeen: "14h ago",
  },
];
