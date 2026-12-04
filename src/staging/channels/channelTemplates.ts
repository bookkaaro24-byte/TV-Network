/**
 * APEX DIGITAL TV — Phase 3.3.21: Channel Templates Library
 * Predefined channel templates for 10 distinct television network formats.
 * Provides default programming structures, resolution targets, metadata, and operational settings.
 */

import { ChannelTemplate, ChannelCategory } from './channelTypes.js';

export const CHANNEL_TEMPLATES: Record<string, ChannelTemplate> = {
  news: {
    id: 'template-news',
    name: '24/7 Breaking News & Current Affairs',
    category: 'news',
    description: 'Round-the-clock live journalism, market updates, investigative journalism, and headline analysis.',
    defaultResolution: '1080p',
    suggestedCallSign: 'APEX-NEWS',
    defaultTimezone: 'UTC',
    programmingFormat: 'Hourly live news wheels with rolling headlines, lower-third tickers, and expert panel analysis.',
    defaultProgrammes: [
      {
        title: 'Apex Global Morning News Wheel',
        shortDescription: 'Comprehensive global news roundup and financial market preview.',
        category: 'News',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'Elena Rostova'
      },
      {
        title: 'Tech & Economy Deep Dive',
        shortDescription: 'In-depth analysis of emerging technologies, AI developments, and silicon industry shifts.',
        category: 'Business',
        durationSec: 1800,
        sourceType: 'FILE',
        hostOrPresenter: 'Marcus Vance'
      },
      {
        title: 'World Headlines Live Bulletin',
        shortDescription: 'Breaking world developments, geopolitical updates, and weather radar.',
        category: 'News',
        durationSec: 1800,
        sourceType: 'LIVE_STREAM',
        hostOrPresenter: 'Sarah Chen'
      }
    ],
    defaultOpsConfig: {
      autoRecover: true,
      maxRetries: 3,
      emergencySlateEnabled: true
    }
  },

  entertainment: {
    id: 'template-entertainment',
    name: 'Prime Entertainment, Drama & Variety',
    category: 'entertainment',
    description: 'Flagship variety shows, serial drama broadcasts, comedy specials, and evening talk shows.',
    defaultResolution: '1080p',
    suggestedCallSign: 'APEX-ENT',
    defaultTimezone: 'UTC',
    programmingFormat: 'Block-scheduled daytime variety leading into prime-time episodic drama and late-night satire.',
    defaultProgrammes: [
      {
        title: 'Apex Prime Drama: Silicon Horizon',
        shortDescription: 'Episode 1: The Founders Dilemma. High-stakes drama set in quantum computing venture.',
        category: 'Drama',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'Cast Ensemble'
      },
      {
        title: 'The Late Evening Satire Hour',
        shortDescription: 'Comedy sketches, cultural critique, and celebrity guest interviews.',
        category: 'Comedy',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'Julian Brooks'
      }
    ],
    defaultOpsConfig: {
      autoRecover: true,
      maxRetries: 3,
      emergencySlateEnabled: true
    }
  },

  movies: {
    id: 'template-movies',
    name: 'Apex Cinema, Blockbusters & Indies',
    category: 'movies',
    description: 'Feature-length cinema, critically acclaimed independent films, and film festival spotlights.',
    defaultResolution: '1080p',
    suggestedCallSign: 'APEX-CINE',
    defaultTimezone: 'UTC',
    programmingFormat: 'Thematic film double-features with director introductions and behind-the-scenes featurettes.',
    defaultProgrammes: [
      {
        title: 'Cinema Spotlight: Neon Odyssey (Sci-Fi)',
        shortDescription: 'A deep space explorer must solve an encrypted distress signal from an abandoned relay.',
        category: 'Sci-Fi Feature',
        durationSec: 5400,
        sourceType: 'FILE',
        hostOrPresenter: 'Dir. Anya K.'
      },
      {
        title: 'Filmmaker Retrospective: The Indie Frontier',
        shortDescription: 'Interview and showcase of award-winning independent micro-budget cinema.',
        category: 'Documentary',
        durationSec: 1800,
        sourceType: 'FILE',
        hostOrPresenter: 'Cinematheque Host'
      }
    ],
    defaultOpsConfig: {
      autoRecover: true,
      maxRetries: 3,
      emergencySlateEnabled: true
    }
  },

  sports: {
    id: 'template-sports',
    name: 'Apex Sports Arena, Live Matches & Highlights',
    category: 'sports',
    description: 'Live tournament coverage, athletic competitions, tactical breakdowns, and highlight reels.',
    defaultResolution: '1080p',
    suggestedCallSign: 'APEX-SPORT',
    defaultTimezone: 'UTC',
    programmingFormat: 'Pre-game analysis desk, live broadcast ingest with low-latency graphics, and post-game breakdown.',
    defaultProgrammes: [
      {
        title: 'Matchday Live: Global Championship Preview',
        shortDescription: 'Team statistics, pitch conditions, and tactical formations ahead of kick-off.',
        category: 'Sports Analysis',
        durationSec: 1800,
        sourceType: 'FILE',
        hostOrPresenter: 'Liam Gallagher'
      },
      {
        title: 'Apex Sports Arena Live Match Ingest',
        shortDescription: 'Live high-framerate broadcast of the featured championship match with live scoreboard.',
        category: 'Live Sports',
        durationSec: 7200,
        sourceType: 'LIVE_STREAM',
        hostOrPresenter: 'Dave Miller & Samira Cole'
      }
    ],
    defaultOpsConfig: {
      autoRecover: true,
      maxRetries: 5,
      emergencySlateEnabled: true
    }
  },

  music: {
    id: 'template-music',
    name: 'Apex Soundwave, Music Videos & Concerts',
    category: 'music',
    description: 'Curated music video blocks, live concert recordings, DJ sets, and artist interviews.',
    defaultResolution: '1080p',
    suggestedCallSign: 'APEX-WAVE',
    defaultTimezone: 'UTC',
    programmingFormat: 'Non-stop video rotation grouped by genre tempo with seamless audio transitions.',
    defaultProgrammes: [
      {
        title: 'Electronic Pulse: High-Energy Beats',
        shortDescription: 'Continuous mix of forward-thinking electronic, synthwave, and techno tracks.',
        category: 'Electronic Music',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'DJ Vector'
      },
      {
        title: 'Studio Sessions: Acoustic Unplugged',
        shortDescription: 'Intimate acoustic performances and live studio recordings with indie singer-songwriters.',
        category: 'Acoustic',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'Aria Ross'
      }
    ],
    defaultOpsConfig: {
      autoRecover: true,
      maxRetries: 3,
      emergencySlateEnabled: true
    }
  },

  documentary: {
    id: 'template-documentary',
    name: 'Apex Discovery, Wildlife & Deep Science',
    category: 'documentary',
    description: 'High-definition nature films, deep space expeditions, historical chronicles, and forensic science.',
    defaultResolution: '1080p',
    suggestedCallSign: 'APEX-DOCS',
    defaultTimezone: 'UTC',
    programmingFormat: 'Serially broadcast docuseries and landmark natural history spectacles.',
    defaultProgrammes: [
      {
        title: 'Cosmic Wonders: The Edge of the Observable Universe',
        shortDescription: 'James Webb telescope imagery exploring primordial galactic clusters.',
        category: 'Astrophysics',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'Dr. Aris Thorne'
      },
      {
        title: 'Wild Ecosystems: The Mariana Abyss',
        shortDescription: 'Submersible expedition documenting bioluminescent deep sea fauna.',
        category: 'Oceanography',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'Capt. Nora Lind'
      }
    ],
    defaultOpsConfig: {
      autoRecover: true,
      maxRetries: 3,
      emergencySlateEnabled: true
    }
  },

  educational: {
    id: 'template-educational',
    name: 'Apex Academy, Masterclasses & Coding',
    category: 'educational',
    description: 'STEM education, software engineering workshops, financial literacy, and university lectures.',
    defaultResolution: '720p',
    suggestedCallSign: 'APEX-ACAD',
    defaultTimezone: 'UTC',
    programmingFormat: 'Modular curriculum lectures with on-screen code breakdowns and review quizzes.',
    defaultProgrammes: [
      {
        title: 'Full-Stack Architecture: Distributed Streaming Pipelines',
        shortDescription: 'Lecture on designing resilient HLS chunking and fault-tolerant media pipelines.',
        category: 'Computer Science',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'Prof. K. Sterling'
      },
      {
        title: 'Economics 101: Macro Fiscal Policies',
        shortDescription: 'Understanding inflation, interest rates, and global supply chains.',
        category: 'Economics',
        durationSec: 1800,
        sourceType: 'FILE',
        hostOrPresenter: 'Dr. Evelyn Bell'
      }
    ],
    defaultOpsConfig: {
      autoRecover: true,
      maxRetries: 3,
      emergencySlateEnabled: true
    }
  },

  kids: {
    id: 'template-kids',
    name: 'Apex Junior, Cartoons & Family Fun',
    category: 'kids',
    description: 'Wholesome animation, educational games, storytelling hours, and family entertainment.',
    defaultResolution: '720p',
    suggestedCallSign: 'APEX-JR',
    defaultTimezone: 'UTC',
    programmingFormat: 'Age-segmented morning cartoon blocks transitioning to family movies in the afternoon.',
    defaultProgrammes: [
      {
        title: 'Pixel Pals: Adventures in Logic Island',
        shortDescription: 'Animated series teaching problem-solving, teamwork, and basic science.',
        category: 'Animation',
        durationSec: 1800,
        sourceType: 'FILE',
        hostOrPresenter: 'Pixel Pals'
      },
      {
        title: 'The Wonder Laboratory for Young Minds',
        shortDescription: 'Fun safe science experiments kids can do with household items.',
        category: 'Educational Kids',
        durationSec: 1800,
        sourceType: 'FILE',
        hostOrPresenter: 'Barnaby Bear'
      }
    ],
    defaultOpsConfig: {
      autoRecover: true,
      maxRetries: 3,
      emergencySlateEnabled: true
    }
  },

  regional: {
    id: 'template-regional',
    name: 'Apex Regional, Local News & Culture',
    category: 'regional',
    description: 'Community-focused municipal broadcasts, local town halls, cultural festivals, and hyper-local traffic.',
    defaultResolution: '720p',
    suggestedCallSign: 'APEX-LOCAL',
    defaultTimezone: 'UTC',
    programmingFormat: 'Live town council streams, local school athletics, and cultural arts highlights.',
    defaultProgrammes: [
      {
        title: 'Metropolitan Community Hour',
        shortDescription: 'Local community leaders discuss transit developments and neighborhood park projects.',
        category: 'Community',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'Clara Gomez'
      },
      {
        title: 'Regional Arts & Folk Heritage',
        shortDescription: 'Showcasing regional culinary traditions and acoustic folk musicians.',
        category: 'Culture',
        durationSec: 1800,
        sourceType: 'FILE',
        hostOrPresenter: 'Mateo Ruiz'
      }
    ],
    defaultOpsConfig: {
      autoRecover: true,
      maxRetries: 3,
      emergencySlateEnabled: true
    }
  },

  general: {
    id: 'template-general',
    name: 'Apex General Broadcast, Community & Variety',
    category: 'general',
    description: 'Balanced mix of daytime information, lifestyle shows, community announcements, and overnight chillout.',
    defaultResolution: '1080p',
    suggestedCallSign: 'APEX-GEN',
    defaultTimezone: 'UTC',
    programmingFormat: 'General-interest broadcast programming suitable for public display and casual viewing.',
    defaultProgrammes: [
      {
        title: 'Apex Morning Lifestyle & Wellness',
        shortDescription: 'Nutritional science, morning mobility exercises, and mindful living.',
        category: 'Lifestyle',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'Rachel Hall'
      },
      {
        title: 'World Horizons: Travel & Architecture',
        shortDescription: 'Exploring sustainable modernist architecture across five continents.',
        category: 'Lifestyle',
        durationSec: 3600,
        sourceType: 'FILE',
        hostOrPresenter: 'Oliver Grey'
      }
    ],
    defaultOpsConfig: {
      autoRecover: true,
      maxRetries: 3,
      emergencySlateEnabled: true
    }
  }
};

export function listChannelTemplates(): ChannelTemplate[] {
  return Object.values(CHANNEL_TEMPLATES);
}

export function getChannelTemplate(templateId: string): ChannelTemplate | null {
  // Support both 'template-news' and 'news' keys
  if (CHANNEL_TEMPLATES[templateId]) {
    return CHANNEL_TEMPLATES[templateId];
  }
  const cleanId = templateId.replace(/^template-/, '');
  if (CHANNEL_TEMPLATES[cleanId]) {
    return CHANNEL_TEMPLATES[cleanId];
  }
  return null;
}
