// Theme-matched HTML and plain-text templates for Savepoint login notifications.
// Every design uses email-safe nested tables with inline CSS, explicit bgcolor
// fallbacks, single-quoted font families (never raw `"` inside style="..."),
// real border frames instead of box-shadow-only chrome, and zero external images
// or scripts so messages render reliably across Gmail, Outlook and Apple Mail.

const DEFAULT_THEME = 'aero';

const THEME_LIST = [
  {
    key: 'aero', name: 'Aero', era: 'Windows Vista / 7', chrome: 'aero',
    outerBg: '#0b5c9e', outerGrad: 'linear-gradient(155deg,#04245a,#0874bc 50%,#053264)',
    cardBg: '#f2f9fe', cardBorder: '#ffffff', cardShadow: '0 10px 28px rgba(0,24,54,0.34)',
    radius: '10px', font: "'Segoe UI',Tahoma,Arial,sans-serif",
    barBg: '#1478c4', barGrad: 'linear-gradient(180deg,#4eb1ec 0%,#1478c4 52%,#0a5ea4 100%)', barText: '#ffffff',
    panelBg: '#ffffff', panelBorder: '#bdd8ea', text: '#162b3d', muted: '#48657d',
    accent: '#0874bc', warningBg: '#e4f1fb', badgeBg: '#dcf7e6', badgeText: '#145a32', badgeBorder: '#84d4a5',
    ctaBg: '#0874bc', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'luna', name: 'Luna', era: 'Windows XP (2001)', chrome: 'xp',
    outerBg: '#0f5696', outerGrad: 'linear-gradient(180deg,#1965a6,#0b3563)',
    cardBg: '#ece9d8', cardBorder: '#0054e3', cardShadow: '0 8px 22px rgba(0,22,74,0.35)',
    radius: '8px 8px 4px 4px', font: 'Tahoma,Verdana,Arial,sans-serif',
    barBg: '#0858dd', barGrad: 'linear-gradient(180deg,#2b83ff 0%,#0858dd 48%,#0045c4 100%)', barText: '#ffffff',
    panelBg: '#ffffff', panelBorder: '#7f9db9', text: '#1b1d24', muted: '#525763',
    accent: '#0054e3', warningBg: '#e2dfd0', badgeBg: '#e2f4d8', badgeText: '#1f5e16', badgeBorder: '#69ad47',
    ctaBg: '#3c9b38', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'classic', name: 'Classic', era: 'Windows 95', chrome: 'win95',
    outerBg: '#008080', outerGrad: '',
    cardBg: '#c0c0c0', cardBorder: '#404040', cardShadow: 'inset 2px 2px 0 #ffffff, inset -2px -2px 0 #808080, 2px 2px 0 #000000',
    radius: '0px', font: "Tahoma,'MS Sans Serif',Arial,sans-serif",
    barBg: '#000080', barGrad: '', barText: '#ffffff',
    panelBg: '#ffffff', panelBorder: '#808080', text: '#161616', muted: '#3c3c3c',
    accent: '#000080', warningBg: '#d4d0c8', badgeBg: '#d4d0c8', badgeText: '#000080', badgeBorder: '#808080',
    ctaBg: '#c0c0c0', ctaGrad: '', ctaText: '#000000', darkCard: false,
  },
  {
    key: 'classic2', name: 'Classic 2', era: 'Windows 98 / ME', chrome: 'win95',
    outerBg: '#376f9b', outerGrad: 'linear-gradient(145deg,#6f9bb7,#376f9b 62%,#325c84)',
    cardBg: '#d4d0c8', cardBorder: '#404040', cardShadow: 'inset 2px 2px 0 #ffffff, inset -2px -2px 0 #808080, 2px 2px 0 #1b3147',
    radius: '0px', font: "Tahoma,'MS Sans Serif',Arial,sans-serif",
    barBg: '#0a246a', barGrad: 'linear-gradient(90deg,#0a246a 0%,#a6caf0 100%)', barText: '#ffffff',
    panelBg: '#ffffff', panelBorder: '#808080', text: '#161616', muted: '#404040',
    accent: '#0a246a', warningBg: '#e4e0d8', badgeBg: '#e4eef8', badgeText: '#0a246a', badgeBorder: '#7c9dc2',
    ctaBg: '#d4d0c8', ctaGrad: '', ctaText: '#000000', darkCard: false,
  },
  {
    key: 'classic3', name: 'Classic 3', era: 'Windows 2000', chrome: 'win95',
    outerBg: '#3a6ea5', outerGrad: '',
    cardBg: '#d4d0c8', cardBorder: '#404040', cardShadow: 'inset 2px 2px 0 #ffffff, inset -2px -2px 0 #808080, 2px 2px 0 #182f48',
    radius: '0px', font: 'Tahoma,Arial,sans-serif',
    barBg: '#0a246a', barGrad: 'linear-gradient(90deg,#0a246a 0%,#6ea0d8 100%)', barText: '#ffffff',
    panelBg: '#f6f5f2', panelBorder: '#808080', text: '#161616', muted: '#444444',
    accent: '#0a246a', warningBg: '#e4e1da', badgeBg: '#dde8f5', badgeText: '#0a246a', badgeBorder: '#6e8eb5',
    ctaBg: '#d4d0c8', ctaGrad: '', ctaText: '#000000', darkCard: false,
  },
  {
    key: 'platinum', name: 'Platinum', era: 'Mac OS 8.5 / 9', chrome: 'platinum',
    outerBg: '#858da8', outerGrad: '',
    cardBg: '#e2e2e2', cardBorder: '#262626', cardShadow: 'inset 1px 1px 0 #ffffff, 3px 4px 0 rgba(0,0,0,0.28)',
    radius: '2px', font: 'Geneva,Verdana,Helvetica,sans-serif',
    barBg: '#dedede', barGrad: 'repeating-linear-gradient(180deg,#d8d8d8 0px,#d8d8d8 1px,#ffffff 1px,#ffffff 2px)', barText: '#141414',
    panelBg: '#ffffff', panelBorder: '#8d8d8d', text: '#161616', muted: '#4f4f4f',
    accent: '#3b4a7a', warningBg: '#d4d4d4', badgeBg: '#eceef7', badgeText: '#2c3966', badgeBorder: '#7c86ab',
    ctaBg: '#d6d6d6', ctaGrad: '', ctaText: '#141414', darkCard: false,
  },
  {
    key: 'aqua', name: 'Aqua', era: 'Mac OS X Panther / Tiger', chrome: 'mac',
    outerBg: '#198dcd', outerGrad: 'linear-gradient(135deg,#194579,#198dcd 52%,#2e68aa)',
    cardBg: '#f6f8fb', cardBorder: '#8da9c4', cardShadow: '0 14px 32px rgba(9,35,66,0.34)',
    radius: '10px', font: "'Lucida Grande','Helvetica Neue',Arial,sans-serif",
    barBg: '#e4eaf2', barGrad: 'linear-gradient(180deg,#f5f7fa 0%,#d7dde6 100%)', barText: '#243140',
    panelBg: '#ffffff', panelBorder: '#c4d2e0', text: '#1a2736', muted: '#4f6378',
    accent: '#1875c7', warningBg: '#e9f0f7', badgeBg: '#dcf1ff', badgeText: '#0f4d85', badgeBorder: '#7cc2f2',
    ctaBg: '#1a7de0', ctaGrad: 'linear-gradient(180deg,#5eb6ff 0%,#1a7de0 55%,#1468c4 100%)', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'mountain', name: 'Mountain Lion', era: 'OS X 10.8', chrome: 'mac',
    outerBg: '#141736', outerGrad: 'linear-gradient(160deg,#080b28,#1f1c47 55%,#2d1b44)',
    cardBg: '#f7f3ea', cardBorder: '#855a35', cardShadow: '0 14px 32px rgba(8,10,20,0.52)',
    radius: '8px', font: "'Helvetica Neue',Helvetica,Arial,sans-serif",
    barBg: '#754e2e', barGrad: 'linear-gradient(180deg,#855a35 0%,#654025 100%)', barText: '#fbf6ec',
    panelBg: '#fffdf8', panelBorder: '#d6c8b0', text: '#2a2119', muted: '#695848',
    accent: '#654025', warningBg: '#ede6d8', badgeBg: '#e7f1fb', badgeText: '#1b476e', badgeBorder: '#8cbfe7',
    ctaBg: '#4a7da4', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'liquidglass', name: 'Liquid Glass', era: 'Nowoczesne szkło', chrome: 'mac',
    outerBg: '#3a8dd6', outerGrad: 'linear-gradient(142deg,#095eb5 2%,#469ce1 38%,#e6c6ab 78%,#c59360 100%)',
    cardBg: '#f7fbff', cardBorder: '#ffffff', cardShadow: '0 18px 42px rgba(12,47,91,0.28)',
    radius: '20px', font: "-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif",
    barBg: '#f2f8ff', barGrad: 'linear-gradient(180deg,#ffffff 0%,#e9f3ff 100%)', barText: '#24344c',
    panelBg: '#ffffff', panelBorder: '#d6e2f0', text: '#20242d', muted: '#4b5a6e',
    accent: '#1467d7', warningBg: '#eaf2fc', badgeBg: '#dceafd', badgeText: '#1455b0', badgeBorder: '#a9cbf8',
    ctaBg: '#1970e5', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'oldlinux', name: 'Old Linux', era: 'UNIX CDE / Motif', chrome: 'cde',
    outerBg: '#3a5473', outerGrad: 'linear-gradient(145deg,#2e4561,#4a6585)',
    cardBg: '#bfc4d0', cardBorder: '#434b5c', cardShadow: 'inset 2px 2px 0 #e6e9f0, inset -2px -2px 0 #6f7687',
    radius: '0px', font: 'Helvetica,Arial,sans-serif',
    barBg: '#6c4968', barGrad: '', barText: '#ffffff',
    panelBg: '#e4e7ee', panelBorder: '#7b8294', text: '#1b1f29', muted: '#454c5c',
    accent: '#6c4968', warningBg: '#cfd4df', badgeBg: '#d8dce8', badgeText: '#4f2c4b', badgeBorder: '#7b8294',
    ctaBg: '#6c4968', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'ulinux', name: 'U Linux', era: 'Ubuntu Ambiance', chrome: 'ubuntu',
    outerBg: '#4c1b3e', outerGrad: 'linear-gradient(145deg,#2c0821,#5e2750 55%,#772953)',
    cardBg: '#f4f3ef', cardBorder: '#3c3b37', cardShadow: '0 12px 30px rgba(24,5,18,0.45)',
    radius: '8px', font: "Ubuntu,'Segoe UI',Arial,sans-serif",
    barBg: '#46443f', barGrad: 'linear-gradient(180deg,#52504a 0%,#3c3b37 100%)', barText: '#f3f1ec',
    panelBg: '#ffffff', panelBorder: '#d2cfc7', text: '#2c2b28', muted: '#605e58',
    accent: '#e95420', warningBg: '#ebe8e1', badgeBg: '#fde8df', badgeText: '#a8340c', badgeBorder: '#f4a889',
    ctaBg: '#e95420', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'flinux', name: 'F Linux', era: 'Fedora / GNOME', chrome: 'gnome',
    outerBg: '#294172', outerGrad: 'linear-gradient(145deg,#1d325c,#325699)',
    cardBg: '#f6f8fb', cardBorder: '#b8c6db', cardShadow: '0 12px 28px rgba(15,28,54,0.34)',
    radius: '10px', font: "Cantarell,'Segoe UI',Arial,sans-serif",
    barBg: '#eef3fa', barGrad: 'linear-gradient(180deg,#ffffff 0%,#e5ecf5 100%)', barText: '#1f314d',
    panelBg: '#ffffff', panelBorder: '#cbd7e6', text: '#1d2736', muted: '#516278',
    accent: '#3c6eb4', warningBg: '#e9eff7', badgeBg: '#e1edfc', badgeText: '#1f4d8c', badgeBorder: '#97bbed',
    ctaBg: '#3c6eb4', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'bee', name: 'Bee', era: 'BeOS R5', chrome: 'beos',
    outerBg: '#07486d', outerGrad: 'linear-gradient(135deg,#063d68,#0e5d84)',
    cardBg: '#dcdcdc', cardBorder: '#505050', cardShadow: 'inset 1px 1px 0 #ffffff, 3px 4px 0 rgba(0,0,0,0.28)',
    radius: '0px', font: 'Verdana,Tahoma,Arial,sans-serif',
    barBg: '#f5c83c', barGrad: '', barText: '#141414',
    panelBg: '#ffffff', panelBorder: '#9a9a9a', text: '#191919', muted: '#505050',
    accent: '#07486d', warningBg: '#ececec', badgeBg: '#fff5cc', badgeText: '#5e4300', badgeBorder: '#d9aa24',
    ctaBg: '#f5c83c', ctaGrad: '', ctaText: '#141414', darkCard: false,
  },
  {
    key: 'dos', name: 'DOS', era: 'MS-DOS / Terminal', chrome: 'dos',
    outerBg: '#080a0a', outerGrad: '',
    cardBg: '#0c100d', cardBorder: '#7ee787', cardShadow: '0 0 0 2px #0c100d, 0 0 0 3px #2e6b38',
    radius: '0px', font: "'Courier New',Consolas,monospace",
    barBg: '#1b3b22', barGrad: '', barText: '#b8ffbf',
    panelBg: '#070a08', panelBorder: '#2c5a34', text: '#d2f5d6', muted: '#7dc788',
    accent: '#f5c962', warningBg: '#151c16', badgeBg: '#231e0f', badgeText: '#f5c962', badgeBorder: '#a88738',
    ctaBg: '#245c30', ctaGrad: '', ctaText: '#e6ffe9', darkCard: true,
  },
  {
    key: 'longhorn', name: 'Longhorn', era: 'Windows Longhorn Slate / Plex', chrome: 'longhorn',
    outerBg: '#0a2b61', outerGrad: 'linear-gradient(155deg,#12478c,#0a2b61 55%,#03172d)',
    cardBg: '#edf1f5', cardBorder: '#273547', cardShadow: '0 0 0 2px #46a7ee, 0 12px 28px rgba(0,16,32,0.55)',
    radius: '7px', font: "'Segoe UI',Tahoma,Arial,sans-serif",
    barBg: '#202b3b', barGrad: 'linear-gradient(180deg,#3a4656 0%,#202b3b 58%,#172434 100%)', barText: '#f1f8ff',
    panelBg: '#ffffff', panelBorder: '#b2c3d4', text: '#223244', muted: '#52657a',
    accent: '#1d65ab', warningBg: '#dfe7f0', badgeBg: '#d8e9fa', badgeText: '#144476', badgeBorder: '#79a8d6',
    ctaBg: '#226caf', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'win311', name: '3.11', era: 'Windows for Workgroups 3.11 (1993)', chrome: 'win311',
    outerBg: '#008080', outerGrad: '',
    cardBg: '#ffffff', cardBorder: '#000000', cardShadow: '0 0 0 3px #c0c0c0, 0 0 0 4px #000000',
    radius: '0px', font: "'MS Sans Serif',Tahoma,Arial,sans-serif",
    barBg: '#000080', barGrad: '', barText: '#ffffff',
    panelBg: '#ffffff', panelBorder: '#000000', text: '#000000', muted: '#262626',
    accent: '#000080', warningBg: '#e8e8e8', badgeBg: '#c0c0c0', badgeText: '#000000', badgeBorder: '#000000',
    ctaBg: '#c0c0c0', ctaGrad: '', ctaText: '#000000', darkCard: false,
  },
  {
    key: 'p1', name: 'P1', era: 'Konsola P1 (1995)', chrome: 'p1',
    outerBg: '#85858b', outerGrad: 'linear-gradient(145deg,#99999f,#797982)',
    cardBg: '#b6b6bd', cardBorder: '#595968', cardShadow: '4px 5px 0 rgba(36,36,48,0.45)',
    radius: '0px', font: 'Tahoma,Verdana,Arial,sans-serif',
    barBg: '#b6b6bd', barGrad: '', barText: '#252550',
    panelBg: '#252a71', panelBorder: '#6e76b8', text: '#f5f4e2', muted: '#cbd1f2',
    accent: '#252a71', warningBg: '#a6a6b0', badgeBg: '#1d5742', badgeText: '#d6ffea', badgeBorder: '#4da387',
    ctaBg: '#2b3182', ctaGrad: '', ctaText: '#f9f6c6', darkCard: true,
  },
  {
    key: 'p2', name: 'P2', era: 'Konsola P2 BIOS (2000)', chrome: 'p2',
    outerBg: '#100e1c', outerGrad: 'radial-gradient(circle at 50% 20%,#1e2454,#0c0a18 70%)',
    cardBg: '#040b1c', cardBorder: '#364d7b', cardShadow: '0 14px 36px rgba(2,4,14,0.65)',
    radius: '2px', font: "'Trebuchet MS',Verdana,Arial,sans-serif",
    barBg: '#081533', barGrad: '', barText: '#dce8ff',
    panelBg: '#0b1733', panelBorder: '#364d7b', text: '#e3edff', muted: '#9bb4dd',
    accent: '#78c6ff', warningBg: '#0b1733', badgeBg: '#102950', badgeText: '#a8e6ff', badgeBorder: '#5496d8',
    ctaBg: '#1c447c', ctaGrad: '', ctaText: '#f0f7ff', darkCard: true,
  },
  {
    key: 'dream', name: 'Dream', era: 'Konsola Dream (1999)', chrome: 'dream',
    outerBg: '#dce4ef', outerGrad: 'linear-gradient(180deg,#eef3f9,#d2dce9)',
    cardBg: '#ffffff', cardBorder: '#b2c2d4', cardShadow: '0 10px 26px rgba(42,64,96,0.16)',
    radius: '14px', font: "'Trebuchet MS','Segoe UI',Arial,sans-serif",
    barBg: '#eef4fa', barGrad: 'linear-gradient(90deg,#f5f8fc 0%,#e5eef7 100%)', barText: '#23364d',
    panelBg: '#f6f9fc', panelBorder: '#cdd9e6', text: '#1d2d3f', muted: '#52677d',
    accent: '#f26d21', warningBg: '#f2f6fa', badgeBg: '#fff0e6', badgeText: '#b84608', badgeBorder: '#f6a878',
    ctaBg: '#f26d21', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'gc', name: 'GC', era: 'Konsola GC BIOS (2001)', chrome: 'gc',
    outerBg: '#161238', outerGrad: 'linear-gradient(155deg,#2c2364,#110d2b)',
    cardBg: '#1c1845', cardBorder: '#7c6ee6', cardShadow: '0 14px 32px rgba(8,5,24,0.58)',
    radius: '10px', font: "'Trebuchet MS','Segoe UI',Arial,sans-serif",
    barBg: '#4c3fa6', barGrad: 'linear-gradient(90deg,#3d318a 0%,#5b4dc2 100%)', barText: '#f5f3ff',
    panelBg: '#241f57', panelBorder: '#6457b8', text: '#eef0ff', muted: '#b8b6e6',
    accent: '#b4a8ff', warningBg: '#26215c', badgeBg: '#312973', badgeText: '#ddd6ff', badgeBorder: '#8b7bf2',
    ctaBg: '#6756d6', ctaGrad: '', ctaText: '#ffffff', darkCard: true,
  },
  {
    key: 'play', name: 'Like to Play', era: 'Nowoczesna konsola', chrome: 'play',
    outerBg: '#e8eef5', outerGrad: 'linear-gradient(160deg,#f4f7fb,#dce5f0)',
    cardBg: '#ffffff', cardBorder: '#cfd9e6', cardShadow: '0 10px 24px rgba(25,44,72,0.12)',
    radius: '14px', font: "'Segoe UI',system-ui,Arial,sans-serif",
    barBg: '#ffffff', barGrad: '', barText: '#1a2738',
    panelBg: '#f4f7fb', panelBorder: '#dbe3ee', text: '#1a2738', muted: '#5a6b82',
    accent: '#00a6d6', warningBg: '#eff4f9', badgeBg: '#e0f7fc', badgeText: '#006a8a', badgeBorder: '#7cd8ee',
    ctaBg: '#e6003c', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: 'x', name: 'X', era: 'Konsola X (2001)', chrome: 'xbox',
    outerBg: '#071106', outerGrad: 'radial-gradient(circle at 25% 25%,#2d5210,#061005 70%)',
    cardBg: '#0e190c', cardBorder: '#657f3b', cardShadow: '0 0 0 2px #233919, 0 14px 32px rgba(0,0,0,0.65)',
    radius: '22px 6px 22px 6px', font: "'Trebuchet MS',Arial,sans-serif",
    barBg: '#1f3317', barGrad: 'linear-gradient(180deg,#294020 0%,#17270e 100%)', barText: '#c8ef9f',
    panelBg: '#14220e', panelBorder: '#4c6837', text: '#e5f3d2', muted: '#adbe98',
    accent: '#b8f25c', warningBg: '#172611', badgeBg: '#254414', badgeText: '#dcff9c', badgeBorder: '#7fb53a',
    ctaBg: '#82af32', ctaGrad: '', ctaText: '#102000', darkCard: true,
  },
  {
    key: 'x360', name: 'X360', era: 'Konsola X360 Blades (2005)', chrome: 'x360',
    outerBg: '#bfc7c4', outerGrad: 'linear-gradient(180deg,#e4e8e3,#9ea9a4)',
    cardBg: '#e8eae1', cardBorder: '#758b6d', cardShadow: '0 10px 26px rgba(25,59,51,0.28)',
    radius: '18px 8px 8px 18px', font: "'Trebuchet MS','Segoe UI',Arial,sans-serif",
    barBg: '#4d7325', barGrad: 'linear-gradient(110deg,#456b20 0%,#52762a 50%,#4b7123 100%)', barText: '#ffffff',
    panelBg: '#f5f5ef', panelBorder: '#a0aa98', text: '#263c29', muted: '#53634f',
    accent: '#4d791c', warningBg: '#dce0d4', badgeBg: '#d8f0c8', badgeText: '#1d4d0e', badgeBorder: '#76ab52',
    ctaBg: '#7caa3b', ctaGrad: '', ctaText: '#102106', darkCard: false,
  },
  {
    key: 'saturn', name: 'Saturn', era: 'Sega Saturn BIOS (1994)', chrome: 'saturn',
    outerBg: '#050814', outerGrad: 'linear-gradient(160deg,#0a1636,#040714 70%)',
    cardBg: '#0a1228', cardBorder: '#325a9c', cardShadow: '0 14px 36px rgba(0,0,0,0.65)',
    radius: '6px', font: "'Trebuchet MS',Verdana,Arial,sans-serif",
    barBg: '#14326d', barGrad: 'linear-gradient(90deg,#102658 0%,#1a4185 100%)', barText: '#e6f5ff',
    panelBg: '#0e1a38', panelBorder: '#2f538f', text: '#e5f2ff', muted: '#99b8dc',
    accent: '#5ee6ff', warningBg: '#112042', badgeBg: '#12314f', badgeText: '#8ef4ff', badgeBorder: '#3aa8cc',
    ctaBg: '#1e63b8', ctaGrad: '', ctaText: '#ffffff', darkCard: true,
  },
  {
    key: 'saturnjp', name: 'Saturn JP', era: 'Sega Saturn Model 1 JP', chrome: 'saturnjp',
    outerBg: '#7d8999', outerGrad: 'linear-gradient(160deg,#9aa6b6,#6c788a)',
    cardBg: '#dde2ea', cardBorder: '#55647a', cardShadow: '0 10px 24px rgba(18,26,38,0.34)',
    radius: '4px', font: "'Trebuchet MS',Tahoma,Arial,sans-serif",
    barBg: '#185bd1', barGrad: '', barText: '#ffffff',
    panelBg: '#f4f6fa', panelBorder: '#9aa7ba', text: '#182233', muted: '#4c5b73',
    accent: '#185bd1', warningBg: '#cfd7e3', badgeBg: '#dce8ff', badgeText: '#12429c', badgeBorder: '#78a2ef',
    ctaBg: '#185bd1', ctaGrad: '', ctaText: '#ffffff', darkCard: false,
  },
  {
    key: '3d', name: '3D', era: 'Savepoint 3D Dark', chrome: 'modern3d',
    outerBg: '#151118', outerGrad: 'radial-gradient(ellipse at 50% 0%,#2d1b2a,#120e16 70%)',
    cardBg: '#1b151e', cardBorder: '#493750', cardShadow: '0 16px 38px rgba(8,6,11,0.68)',
    radius: '14px', font: "system-ui,-apple-system,'Segoe UI',Arial,sans-serif",
    barBg: '#271d2b', barGrad: '', barText: '#fbf4f8',
    panelBg: '#271d2b', panelBorder: '#493750', text: '#fbf4f8', muted: '#d1bbc9',
    accent: '#ffcdc9', warningBg: '#281d2c', badgeBg: '#3c2537', badgeText: '#ffcdc9', badgeBorder: '#8c5368',
    ctaBg: '#713449', ctaGrad: '', ctaText: '#fbf4f8', darkCard: true,
  },
  {
    key: 'grid', name: 'Grid', era: 'Light Cycle / Tron HUD', chrome: 'grid',
    outerBg: '#050911', outerGrad: 'linear-gradient(180deg,#050911,#0a1d2c 55%,#050b13)',
    cardBg: '#07111d', cardBorder: '#1ee7ff', cardShadow: '0 0 18px rgba(30,231,255,0.22)',
    radius: '4px', font: "'Segoe UI',Consolas,Arial,sans-serif",
    barBg: '#0b1e30', barGrad: '', barText: '#abfaff',
    panelBg: '#0b1929', panelBorder: '#1c6d85', text: '#dffaff', muted: '#7dc5d6',
    accent: '#1ee7ff', warningBg: '#0c1d2e', badgeBg: '#102d3d', badgeText: '#7ef6ff', badgeBorder: '#1ee7ff',
    ctaBg: '#ff702e', ctaGrad: '', ctaText: '#081018', darkCard: true,
  },
].map(entry => Object.freeze(entry));

const THEME_MAP = new Map(THEME_LIST.map(theme => [theme.key, theme]));

export const LOGIN_EMAIL_THEMES = Object.freeze(THEME_LIST.map(theme => theme.key));

export function normalizeEmailTheme(value) {
  return typeof value === 'string' && THEME_MAP.has(value) ? value : DEFAULT_THEME;
}

export function normalizeEmailLanguage(value) {
  return value === 'en' ? 'en' : 'pl';
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    '\'': '&#39;',
  }[char]));
}

function cleanInlineText(value, maxLength = 160) {
  return String(value ?? '')
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function sanitizeAppUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return '';
    return parsed.pathname === '/' ? parsed.origin : `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '';
  }
}

export function describeLocation(cf) {
  if (!cf || typeof cf !== 'object') return '';
  const city = cleanInlineText(cf.city, 60);
  const country = cleanInlineText(cf.country, 8).toUpperCase();
  if (city && country) return `${city}, ${country}`;
  return city || country || '';
}

export function describeDevice(userAgent) {
  if (typeof userAgent !== 'string' || !userAgent.trim()) return '';
  const ua = userAgent.slice(0, 512);
  let browser = '';
  if (/Edg(?:A|iOS)?\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser\//i.test(ua)) browser = 'Samsung Internet';
  else if (/Firefox\/|FxiOS\//i.test(ua)) browser = 'Firefox';
  else if (/CriOS\/|Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\/|Chromium\//i.test(ua)) browser = 'Safari';

  let os = '';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  if (browser && os) return `${browser} · ${os}`;
  return browser || os || '';
}

function backgroundCss(color, gradient) {
  return gradient
    ? `background-color:${color};background:${color};background-image:${gradient};`
    : `background-color:${color};background:${color};`;
}

function localizedCopy(language) {
  if (language === 'en') {
    return {
      lang: 'en',
      subject: 'Savepoint — successful sign-in',
      badge: 'SIGN-IN CONFIRMED',
      heading: 'New sign-in to your collection',
      intro: 'We recorded a successful sign-in to your Savepoint game library.',
      labels: {
        account: 'Account',
        time: 'Time',
        ip: 'IP address',
        location: 'Approx. location',
        device: 'Browser / OS',
        theme: 'Active theme',
      },
      warningTitle: 'Was this not you?',
      warningBody: 'Change your password immediately and sign out active sessions in Savepoint.',
      cta: 'Open Savepoint',
      footer: 'Automated security notification from Savepoint 2.0. Do not reply to this message.',
      themeEraOverrides: {
        liquidglass: 'Modern glass',
        p1: 'P1 Console (1995)',
        p2: 'P2 BIOS (2000)',
        dream: 'Dream Console (1999)',
        gc: 'GC BIOS (2001)',
        play: 'Modern console',
        x: 'X Console (2001)',
        x360: 'X360 Blades (2005)',
      },
    };
  }
  return {
    lang: 'pl',
    subject: 'Savepoint — udane logowanie',
    badge: 'UDANE LOGOWANIE',
    heading: 'Nowe logowanie do Twojej kolekcji',
    intro: 'Zarejestrowaliśmy poprawne logowanie do Twojej biblioteki gier Savepoint.',
    labels: {
      account: 'Konto',
      time: 'Czas',
      ip: 'Adres IP',
      location: 'Przybliżona lokalizacja',
      device: 'Przeglądarka / System',
      theme: 'Aktywny motyw',
    },
    warningTitle: 'To nie Ty się logowałeś?',
    warningBody: 'Niezwłocznie zmień hasło dostępu i zakończ aktywne sesje w aplikacji Savepoint.',
    cta: 'Otwórz Savepoint',
    footer: 'Automatyczne powiadomienie bezpieczeństwa z Savepoint 2.0. Nie odpowiadaj na tę wiadomość.',
    themeEraOverrides: {},
  };
}

function renderWindowBar(t, eraLabel) {
  const titleLabel = t.chrome === 'dos'
    ? 'C:\\SAVEPOINT\\AUTH_LOG.EXE'
    : `Savepoint — ${t.name}`;
  const barStyle = backgroundCss(t.barBg, t.barGrad);

  if (t.chrome === 'win311') {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.barBg}" style="${barStyle}border-bottom:1px solid #000000;"><tr>`
      + '<td width="26" align="center" bgcolor="#c0c0c0" style="background-color:#c0c0c0;border-right:1px solid #000000;padding:4px 0;font-weight:700;color:#000000;font-size:13px;line-height:1;">&#8212;</td>'
      + `<td align="center" style="padding:5px 8px;color:#ffffff;font-weight:700;font-size:13px;letter-spacing:0.2px;">${escapeHtml(titleLabel)}</td>`
      + '<td width="22" align="center" bgcolor="#c0c0c0" style="background-color:#c0c0c0;border-left:1px solid #000000;padding:4px 0;color:#000000;font-size:10px;font-weight:700;">&#9660;</td>'
      + '<td width="22" align="center" bgcolor="#c0c0c0" style="background-color:#c0c0c0;border-left:1px solid #000000;padding:4px 0;color:#000000;font-size:10px;font-weight:700;">&#9650;</td>'
      + '</tr></table>';
  }

  if (t.chrome === 'win95' || t.chrome === 'xp') {
    const btnBg = t.chrome === 'xp' ? '#d9482e' : '#c0c0c0';
    const btnText = t.chrome === 'xp' ? '#ffffff' : '#000000';
    const btnBorder = t.chrome === 'xp' ? '1px solid #ffffff' : '1px solid #404040';
    const btnRadius = t.chrome === 'xp' ? '3px' : '0px';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.barBg}" style="${barStyle}"><tr>`
      + `<td style="padding:7px 10px;color:${t.barText};font-weight:700;font-size:13px;">${escapeHtml(titleLabel)}</td>`
      + '<td width="70" align="right" style="padding:5px 8px;white-space:nowrap;">'
      + `<span style="display:inline-block;width:18px;height:16px;line-height:15px;text-align:center;background-color:#c0c0c0;color:#000000;border:1px solid #404040;border-radius:${btnRadius};font-size:11px;font-weight:700;margin-right:2px;">_</span>`
      + `<span style="display:inline-block;width:18px;height:16px;line-height:15px;text-align:center;background-color:${btnBg};color:${btnText};border:${btnBorder};border-radius:${btnRadius};font-size:11px;font-weight:700;">&times;</span>`
      + '</td></tr></table>';
  }

  if (t.chrome === 'mac' || t.chrome === 'ubuntu') {
    const dots = t.chrome === 'ubuntu'
      ? ['#e95420', '#706d66', '#706d66']
      : ['#ff5f57', '#ffbd2e', '#28c840'];
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.barBg}" style="${barStyle}border-bottom:1px solid ${t.panelBorder};"><tr>`
      + '<td width="64" style="padding:9px 12px;white-space:nowrap;">'
      + `<span style="display:inline-block;width:10px;height:10px;border-radius:99px;background-color:${dots[0]};margin-right:5px;"></span>`
      + `<span style="display:inline-block;width:10px;height:10px;border-radius:99px;background-color:${dots[1]};margin-right:5px;"></span>`
      + `<span style="display:inline-block;width:10px;height:10px;border-radius:99px;background-color:${dots[2]};"></span>`
      + '</td>'
      + `<td align="center" style="padding:9px 8px;color:${t.barText};font-weight:600;font-size:12px;">${escapeHtml(titleLabel)}</td>`
      + '<td width="64" style="padding:9px 12px;">&nbsp;</td>'
      + '</tr></table>';
  }

  if (t.chrome === 'platinum') {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.barBg}" style="${barStyle}border-bottom:1px solid #666666;"><tr>`
      + '<td width="28" align="center" style="padding:5px 6px;"><span style="display:inline-block;width:11px;height:11px;border:1px solid #333333;background-color:#d8d8d8;"></span></td>'
      + `<td align="center" style="padding:4px 8px;"><span style="background-color:#e2e2e2;padding:1px 10px;color:#141414;font-weight:700;font-size:12px;">${escapeHtml(titleLabel)}</span></td>`
      + '<td width="28">&nbsp;</td>'
      + '</tr></table>';
  }

  if (t.chrome === 'beos') {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
      + `<td style="padding:0;"><span style="display:inline-block;background-color:#f5c83c;color:#141414;font-family:${t.font};font-weight:700;font-size:12px;padding:6px 14px;border:1px solid #505050;border-bottom:0;">${escapeHtml(titleLabel)}</span></td>`
      + '</tr></table>';
  }

  if (t.chrome === 'p1') {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.barBg}" style="${barStyle}border-bottom:2px solid #77778b;"><tr>`
      + '<td width="34" style="padding:9px 0 9px 12px;">'
      + '<table role="presentation" cellpadding="0" cellspacing="2" border="0">'
      + '<tr><td width="8" height="8" bgcolor="#b9453f" style="background-color:#b9453f;font-size:1px;line-height:1px;">&nbsp;</td><td width="8" height="8" bgcolor="#b99a2b" style="background-color:#b99a2b;font-size:1px;line-height:1px;">&nbsp;</td></tr>'
      + '<tr><td width="8" height="8" bgcolor="#277f77" style="background-color:#277f77;font-size:1px;line-height:1px;">&nbsp;</td><td width="8" height="8" bgcolor="#405fa7" style="background-color:#405fa7;font-size:1px;line-height:1px;">&nbsp;</td></tr>'
      + '</table></td>'
      + '<td style="padding:9px 10px;color:#252550;font-weight:700;font-size:13px;letter-spacing:1px;text-transform:uppercase;">SAVEPOINT // MEMORY CARD</td>'
      + '<td align="right" style="padding:9px 12px;color:#2e2e4d;font-family:\'Courier New\',monospace;font-size:11px;font-weight:700;">P1</td>'
      + '</tr></table>';
  }

  if (t.chrome === 'saturn' || t.chrome === 'saturnjp') {
    const ringCol = t.chrome === 'saturn' ? '#5ee6ff' : '#ffffff';
    const dotCol = t.chrome === 'saturn' ? '#f0c35a' : '#8ef4ff';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.barBg}" style="${barStyle}border-bottom:2px solid ${t.accent};"><tr>`
      + `<td style="padding:10px 14px;color:${t.barText};font-weight:700;font-size:13px;letter-spacing:0.8px;">`
      + `<span style="display:inline-block;width:12px;height:12px;border-radius:99px;border:2px solid ${ringCol};vertical-align:middle;margin-right:8px;"></span>${escapeHtml(titleLabel)}</td>`
      + `<td align="right" style="padding:10px 14px;color:${dotCol};font-size:11px;font-weight:700;letter-spacing:1px;white-space:nowrap;">BIOS AUTH</td>`
      + '</tr></table>';
  }

  if (t.chrome === 'dos') {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.barBg}" style="${barStyle}border-bottom:1px solid #7ee787;"><tr>`
      + `<td style="padding:8px 12px;color:${t.barText};font-family:'Courier New',Consolas,monospace;font-weight:700;font-size:12px;">[ ${escapeHtml(titleLabel)} ]</td>`
      + '<td align="right" style="padding:8px 12px;color:#f5c962;font-family:\'Courier New\',Consolas,monospace;font-size:11px;white-space:nowrap;">STATUS: OK</td>'
      + '</tr></table>';
  }

  if (t.chrome === 'grid') {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.barBg}" style="${barStyle}border-bottom:2px solid #1ee7ff;"><tr>`
      + '<td style="padding:10px 14px;color:#abfaff;font-weight:700;font-size:12px;letter-spacing:1.6px;text-transform:uppercase;">// SAVEPOINT GRID ACCESS</td>'
      + '<td align="right" style="padding:10px 14px;"><span style="display:inline-block;width:28px;height:4px;background-color:#ff702e;"></span></td>'
      + '</tr></table>';
  }

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.barBg}" style="${barStyle}border-bottom:1px solid ${t.panelBorder};"><tr>`
    + `<td style="padding:10px 16px;color:${t.barText};font-weight:700;font-size:13px;letter-spacing:0.2px;">${escapeHtml(titleLabel)}</td>`
    + `<td align="right" style="padding:10px 16px;color:${t.barText};font-size:11px;opacity:0.86;">${escapeHtml(eraLabel)}</td>`
    + '</tr></table>';
}

function cardBorderCss(t) {
  if (t.chrome === 'win95') {
    return 'border-top:2px solid #ffffff;border-left:2px solid #ffffff;border-right:2px solid #404040;border-bottom:2px solid #404040;';
  }
  if (t.chrome === 'cde') {
    return 'border-top:2px solid #e6e9f0;border-left:2px solid #e6e9f0;border-right:2px solid #434b5c;border-bottom:2px solid #434b5c;';
  }
  if (t.chrome === 'beos') {
    return 'border-top:2px solid #ffffff;border-left:2px solid #ffffff;border-right:2px solid #505050;border-bottom:2px solid #505050;';
  }
  const width = t.chrome === 'win311' ? '1px' : '2px';
  return `border:${width} solid ${t.cardBorder};`;
}

function wrapCardFrame(t, cardHtml) {
  // Real outer border frames so Gmail / Outlook render iconic double-borders
  // even when box-shadow is stripped.
  if (t.chrome === 'win311') {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#c0c0c0" style="background-color:#c0c0c0;border:1px solid #000000;border-collapse:separate;border-spacing:0;">'
      + `<tr><td bgcolor="#c0c0c0" style="background-color:#c0c0c0;padding:3px;">${cardHtml}</td></tr></table>`;
  }
  if (t.chrome === 'longhorn') {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#46a7ee" style="background-color:#46a7ee;border:2px solid #46a7ee;border-radius:9px;border-collapse:separate;border-spacing:0;">'
      + `<tr><td style="padding:0;">${cardHtml}</td></tr></table>`;
  }
  if (t.chrome === 'dos') {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0c100d" style="background-color:#0c100d;border:1px solid #2e6b38;border-collapse:separate;border-spacing:0;">'
      + `<tr><td bgcolor="#0c100d" style="background-color:#0c100d;padding:2px;">${cardHtml}</td></tr></table>`;
  }
  if (t.chrome === 'xbox') {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#233919" style="background-color:#233919;border:2px solid #233919;border-radius:24px 8px 24px 8px;border-collapse:separate;border-spacing:0;">'
      + `<tr><td style="padding:0;">${cardHtml}</td></tr></table>`;
  }
  if (t.chrome === 'win95') {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#000000" style="background-color:#000000;border:1px solid #000000;border-collapse:separate;border-spacing:0;">'
      + `<tr><td style="padding:0;">${cardHtml}</td></tr></table>`;
  }
  return cardHtml;
}

export function buildLoginEmail({
  username,
  ip,
  time,
  theme,
  language = 'pl',
  location = '',
  device = '',
  appUrl = '',
}) {
  const themeKey = normalizeEmailTheme(theme);
  const lang = normalizeEmailLanguage(language);
  const t = THEME_MAP.get(themeKey);
  const c = localizedCopy(lang);
  const date = time instanceof Date ? time : new Date(Number(time) * 1000);
  const localDate = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'pl-PL', {
    timeZone: 'Europe/Warsaw',
    dateStyle: 'long',
    timeStyle: 'long',
  }).format(date);

  const safeAccount = cleanInlineText(username, 120) || '—';
  const safeIp = cleanInlineText(ip, 64) || '—';
  const safeLocation = cleanInlineText(location, 80);
  const safeDevice = cleanInlineText(device, 80);
  const safeUrl = sanitizeAppUrl(appUrl);
  const eraLabel = c.themeEraOverrides[themeKey] ?? t.era;

  const rows = [
    { key: 'account', label: c.labels.account, value: safeAccount, mono: false },
    { key: 'time', label: c.labels.time, value: localDate, mono: false },
    { key: 'ip', label: c.labels.ip, value: safeIp, mono: true },
  ];
  if (safeLocation) rows.push({ key: 'location', label: c.labels.location, value: safeLocation, mono: false });
  if (safeDevice) rows.push({ key: 'device', label: c.labels.device, value: safeDevice, mono: false });
  rows.push({ key: 'theme', label: c.labels.theme, value: t.name, mono: false });

  const textLines = [
    `${c.heading} (${c.badge})`,
    '',
    ...rows.map(row => `${row.label}: ${row.value}`),
    '',
    `${c.warningTitle} ${c.warningBody}`,
  ];
  if (safeUrl) textLines.push('', safeUrl);
  textLines.push('', c.footer);
  const text = textLines.join('\n');

  const detailRowsHtml = rows.map((row, idx) => {
    const borderTop = idx === 0 ? '' : `border-top:1px solid ${t.panelBorder};`;
    const monoVal = (row.mono || t.chrome === 'dos' || t.chrome === 'p1')
      ? "font-family:'Courier New',Consolas,monospace;"
      : '';
    return '<tr>'
      + `<td width="42%" bgcolor="${t.panelBg}" style="background-color:${t.panelBg};padding:8px 12px;${borderTop}font-size:12px;color:${t.muted};vertical-align:top;">${escapeHtml(row.label)}</td>`
      + `<td width="58%" align="right" bgcolor="${t.panelBg}" style="background-color:${t.panelBg};padding:8px 12px;${borderTop}font-size:12px;font-weight:700;color:${t.text};${monoVal}vertical-align:top;word-break:break-word;">${escapeHtml(row.value)}</td>`
      + '</tr>';
  }).join('');

  const isBeos = t.chrome === 'beos';
  const x360BladesCol = t.chrome === 'x360'
    ? '<td width="14" bgcolor="#7caa3b" style="background-color:#7caa3b;border-right:2px solid #a3c5dc;padding:0;font-size:1px;line-height:1px;">&nbsp;</td>'
      + '<td width="6" bgcolor="#d4a86b" style="background-color:#d4a86b;border-right:1px solid #758b6d;padding:0;font-size:1px;line-height:1px;">&nbsp;</td>'
    : '';

  const ctaRadius = t.radius === '0px'
    ? '0px'
    : (t.chrome === 'mac' || t.key === 'liquidglass' ? '999px' : '6px');
  const ctaBorder = t.chrome === 'win95' || t.chrome === 'win311' ? '#000000' : t.accent;
  const ctaStyle = `${backgroundCss(t.ctaBg, t.ctaGrad)}color:${t.ctaText};border:1px solid ${ctaBorder};border-radius:${ctaRadius};display:inline-block;padding:9px 18px;font-size:12px;font-weight:700;text-decoration:none;`;
  const ctaRowHtml = safeUrl
    ? `<tr><td align="left" style="padding-bottom:14px;"><a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="${ctaStyle}"><span style="color:${t.ctaText};text-decoration:none;">${escapeHtml(c.cta)} &rarr;</span></a></td></tr>`
    : '';

  const preheader = `${c.labels.account}: ${safeAccount} · ${c.labels.ip}: ${safeIp} · ${c.labels.theme}: ${t.name}`;
  const headingColor = t.chrome === 'p1' ? '#252550' : t.text;
  const introColor = t.chrome === 'p1' ? '#2e2e4d' : t.muted;
  const warningColor = t.chrome === 'p1' ? '#202036' : t.text;
  const footerColor = t.chrome === 'p1' ? '#3a3a52' : t.muted;
  const badgeRadius = t.radius === '0px' ? '0px' : '999px';
  const panelRadius = t.radius === '0px' ? '0px' : '8px';
  const warningRadius = t.radius === '0px' ? '0px' : '4px';

  const innerCard = `<div style="background-color:${t.cardBg};${cardBorderCss(t)}border-radius:${t.radius};overflow:hidden;font-family:${t.font};">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.cardBg}" style="background-color:${t.cardBg};border-collapse:separate;border-spacing:0;font-family:${t.font};">`
    + (isBeos ? '' : `<tr><td colspan="${t.chrome === 'x360' ? 3 : 1}" style="padding:0;">${renderWindowBar(t, eraLabel)}</td></tr>`)
    + '<tr>'
    + x360BladesCol
    + `<td bgcolor="${t.cardBg}" style="background-color:${t.cardBg};padding:20px 20px 18px;color:${t.text};font-family:${t.font};">`
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">'
    + `<tr><td style="padding-bottom:10px;"><span style="display:inline-block;padding:3px 10px;border-radius:${badgeRadius};background-color:${t.badgeBg};color:${t.badgeText};border:1px solid ${t.badgeBorder};font-size:11px;font-weight:700;letter-spacing:0.6px;">&#10003; ${escapeHtml(c.badge)}</span></td></tr>`
    + `<tr><td style="padding-bottom:6px;font-size:19px;font-weight:700;line-height:1.25;color:${headingColor};">${escapeHtml(c.heading)}</td></tr>`
    + `<tr><td style="padding-bottom:16px;font-size:13px;line-height:1.5;color:${introColor};">${escapeHtml(c.intro)}</td></tr>`
    + `<tr><td style="padding-bottom:16px;"><div style="background-color:${t.panelBg};border:1px solid ${t.panelBorder};border-radius:${panelRadius};overflow:hidden;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.panelBg}" style="background-color:${t.panelBg};border-collapse:separate;border-spacing:0;">${detailRowsHtml}</table></div></td></tr>`
    + `<tr><td style="padding-bottom:16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.warningBg}" style="background-color:${t.warningBg};border-left:3px solid ${t.accent};border-radius:${warningRadius};"><tr><td bgcolor="${t.warningBg}" style="background-color:${t.warningBg};padding:10px 12px;font-size:12px;line-height:1.45;color:${warningColor};"><strong>${escapeHtml(c.warningTitle)}</strong> ${escapeHtml(c.warningBody)}</td></tr></table></td></tr>`
    + ctaRowHtml
    + `<tr><td style="padding-top:10px;border-top:1px solid ${t.panelBorder};font-size:11px;line-height:1.45;color:${footerColor};">${escapeHtml(c.footer)}</td></tr>`
    + '</table></td></tr></table></div>';

  const cardBody = wrapCardFrame(t, innerCard);

  const html = '<!doctype html>'
    + `<html lang="${c.lang}">`
    + '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">'
    + `<title>${escapeHtml(c.subject)}</title></head>`
    + `<body bgcolor="${t.outerBg}" style="margin:0;padding:0;background-color:${t.outerBg};">`
    + `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(preheader)}</div>`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.outerBg}" style="${backgroundCss(t.outerBg, t.outerGrad)}">`
    + '<tr><td align="center" style="padding:24px 14px;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">'
    + (isBeos ? `<tr><td style="padding:0;">${renderWindowBar(t, eraLabel)}</td></tr>` : '')
    + `<tr><td style="padding:0;">${cardBody}</td></tr>`
    + '</table></td></tr></table>'
    + '</body></html>';

  return {
    subject: c.subject,
    text,
    html,
    themeKey: t.key,
    themeName: t.name,
  };
}
