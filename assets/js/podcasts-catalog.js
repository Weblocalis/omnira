/*
 * Curated public podcast directory for Omnira.
 * Add a new source by appending an object with a unique `id`, `title`, `category`,
 * `language`, and a public HTTPS RSS/Atom `feedUrl`.
 * All feed XML is fetched and sanitized server-side via /api/podcasts.
 */
window.PODCAST_SOURCES = [
  {
    id: 'bbc-global-news',
    title: 'Global News Podcast',
    author: 'BBC World Service',
    description: 'The latest international news headlines and stories from the BBC World Service.',
    category: 'news',
    language: 'en',
    feedUrl: 'https://podcasts.files.bbci.co.uk/p02nq0gn.rss',
    website: 'https://www.bbc.co.uk/programmes/p02nq0gn',
    imageUrl: ''
  },
  {
    id: 'npr-news-now',
    title: 'NPR News Now',
    author: 'NPR',
    description: 'Hourly five-minute briefings covering major world and national news.',
    category: 'news',
    language: 'en',
    feedUrl: 'https://feeds.npr.org/500005/podcast.xml',
    website: 'https://www.npr.org/podcasts/500005/npr-news-now',
    imageUrl: ''
  },
  {
    id: 'ted-talks-daily',
    title: 'TED Talks Daily',
    author: 'TED',
    description: 'Thought-provoking talks on science, design, culture, business, and global ideas.',
    category: 'culture',
    language: 'en',
    feedUrl: 'https://feeds.feedburner.com/TEDTalks_audio',
    website: 'https://www.ted.com/podcasts/ted-talks-daily',
    imageUrl: ''
  },
  {
    id: '99-percent-invisible',
    title: '99% Invisible',
    author: 'Roman Mars',
    description: 'Stories about the unnoticed architecture and design shaping our world.',
    category: 'design',
    language: 'en',
    feedUrl: 'https://feeds.simplecast.com/BqbsxVfO',
    website: 'https://99percentinvisible.org/',
    imageUrl: ''
  },
  {
    id: 'radio-france-les-pieds-sur-terre',
    title: 'Les Pieds sur terre',
    author: 'France Culture',
    description: 'Reportages immersifs et récits de vie sans commentaire, chaque jour sur France Culture.',
    category: 'society',
    language: 'fr',
    feedUrl: 'https://radiofrance-podcast.net/podcast09/rss_10078.xml',
    website: 'https://www.radiofrance.fr/franceculture/podcasts/les-pieds-sur-terre',
    imageUrl: ''
  },
  {
    id: 'radio-france-affaires-etrangeres',
    title: 'Affaires étrangères',
    author: 'France Culture',
    description: 'Analyses et décryptages de la géopolitique et des grands enjeux internationaux.',
    category: 'news',
    language: 'fr',
    feedUrl: 'https://radiofrance-podcast.net/podcast09/rss_10076.xml',
    website: 'https://www.radiofrance.fr/franceculture/podcasts/affaires-etrangeres',
    imageUrl: ''
  },
  {
    id: 'radio-france-la-methode-scientifique',
    title: 'La Science, CQFD',
    author: 'France Culture',
    description: 'L’actualité scientifique décryptée avec des chercheurs, des spécialistes et des débats.',
    category: 'science',
    language: 'fr',
    feedUrl: 'https://radiofrance-podcast.net/podcast09/rss_14312.xml',
    website: 'https://www.radiofrance.fr/franceculture/podcasts/la-science-cqfd',
    imageUrl: ''
  },
  {
    id: 'radio-france-affaires-sensibles',
    title: 'Affaires sensibles',
    author: 'France Inter',
    description: 'Grandes affaires historiques, politiques et culturelles racontées par Fabrice Drouelle.',
    category: 'history',
    language: 'fr',
    feedUrl: 'https://radiofrance-podcast.net/podcast09/rss_13940.xml',
    website: 'https://www.radiofrance.fr/franceinter/podcasts/affaires-sensibles',
    imageUrl: ''
  },
  {
    id: 'bbc-discovery',
    title: 'Discovery',
    author: 'BBC World Service',
    description: 'Explorations into the breakthroughs, questions, and discoveries in science.',
    category: 'science',
    language: 'en',
    feedUrl: 'https://podcasts.files.bbci.co.uk/p002w557.rss',
    website: 'https://www.bbc.co.uk/programmes/p002w557',
    imageUrl: ''
  },
  {
    id: 'vergecast',
    title: 'The Vergecast',
    author: 'The Verge',
    description: 'Weekly conversations about technology, gadgets, science, and digital culture.',
    category: 'tech',
    language: 'en',
    feedUrl: 'https://feeds.megaphone.fm/vergecast',
    website: 'https://www.theverge.com/the-vergecast',
    imageUrl: ''
  },
  {
    id: 'bbc-business-daily',
    title: 'Business Daily',
    author: 'BBC World Service',
    description: 'Daily reporting and insight into the global economy, markets, and work.',
    category: 'business',
    language: 'en',
    feedUrl: 'https://podcasts.files.bbci.co.uk/p002vsxs.rss',
    website: 'https://www.bbc.co.uk/programmes/p002vsxs',
    imageUrl: ''
  },
  {
    id: 'radio-france-la-terre-au-carre',
    title: 'La Terre au carré',
    author: 'France Inter',
    description: 'Écologie, nature, climat et solutions concrètes pour la planète.',
    category: 'science',
    language: 'fr',
    feedUrl: 'https://radiofrance-podcast.net/podcast09/rss_10212.xml',
    website: 'https://www.radiofrance.fr/franceinter/podcasts/la-terre-au-carre',
    imageUrl: ''
  }
];
