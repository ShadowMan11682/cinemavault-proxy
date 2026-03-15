const express = require('express');
const axios   = require('axios');
const cheerio = require('cheerio');
const cors    = require('cors');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// ── HEADERS that mimic a real browser ──────────────────────────────────────
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  'Connection': 'keep-alive',
  'Upgrade-Insecure-Requests': '1',
};

// ── HELPER: extract m3u8/mp4 from page HTML ─────────────────────────────────
function extractStreams(html, sourceLabel) {
  const streams = [];
  const patterns = [
    // m3u8 patterns
    /file\s*:\s*["']([^"']+\.m3u8[^"']*)/gi,
    /source\s*:\s*["']([^"']+\.m3u8[^"']*)/gi,
    /["']([https?:\/\/[^"']+\.m3u8[^"']*)/gi,
    /hls[Uu]rl\s*[:=]\s*["']([^"']+)/gi,
    /hlsUrl\s*=\s*["']([^"']+)/gi,
    // mp4 patterns
    /file\s*:\s*["']([^"']+\.mp4[^"']*)/gi,
    /["']([https?:\/\/[^"']+\.mp4[^"']*)/gi,
    // jwplayer
    /jwplayer\([^)]+\)\.setup\(\{[^}]*file\s*:\s*["']([^"']+)/gi,
    // generic video src
    /videoUrl\s*[:=]\s*["']([^"']+)/gi,
    /streamUrl\s*[:=]\s*["']([^"']+)/gi,
    /playUrl\s*[:=]\s*["']([^"']+)/gi,
  ];

  patterns.forEach(pattern => {
    let match;
    const regex = new RegExp(pattern.source, pattern.flags);
    while ((match = regex.exec(html)) !== null) {
      const url = match[1];
      if (url && (url.includes('.m3u8') || url.includes('.mp4')) && url.startsWith('http')) {
        const quality = url.includes('1080') ? '1080p' :
                       url.includes('720')  ? '720p'  :
                       url.includes('480')  ? '480p'  :
                       url.includes('360')  ? '360p'  : 'Auto';
        if (!streams.find(s => s.url === url)) {
          streams.push({ url, quality, provider: sourceLabel, direct: true });
        }
      }
    }
  });

  return streams;
}

// ── HELPER: fetch page and extract streams ──────────────────────────────────
async function scrapeStreams(url, label) {
  try {
    const res = await axios.get(url, {
      headers: { ...HEADERS, 'Referer': new URL(url).origin },
      timeout: 10000,
      maxRedirects: 5,
    });
    return extractStreams(res.data, label);
  } catch(e) {
    return [];
  }
}

// ── MAIN ENDPOINT: GET /streams?tmdb=ID&type=movie|tv&season=S&episode=E ────
app.get('/streams', async (req, res) => {
  const { tmdb, type = 'movie', season = 1, episode = 1 } = req.query;
  if (!tmdb) return res.status(400).json({ error: 'tmdb id required' });

  const isTV = type === 'tv';
  let allStreams = [];

  // ── Source 1: vidsrc.to ──────────────────────────────────────────────────
  try {
    const vidsrcUrl = isTV
      ? `https://vidsrc.to/embed/tv/${tmdb}/${season}/${episode}`
      : `https://vidsrc.to/embed/movie/${tmdb}`;
    const vidsrcStreams = await scrapeStreams(vidsrcUrl, 'VidSrc');
    allStreams.push(...vidsrcStreams);
  } catch(e) {}

  // ── Source 2: vidsrc.me ──────────────────────────────────────────────────
  try {
    const vidsrcMeUrl = isTV
      ? `https://vidsrc.me/embed/tv?tmdb=${tmdb}&season=${season}&episode=${episode}`
      : `https://vidsrc.me/embed/movie?tmdb=${tmdb}`;
    const vidsrcMeStreams = await scrapeStreams(vidsrcMeUrl, 'VidSrc.me');
    allStreams.push(...vidsrcMeStreams);
  } catch(e) {}

  // ── Source 3: smashystream ───────────────────────────────────────────────
  try {
    const smashyUrl = isTV
      ? `https://player.smashy.stream/tv/${tmdb}?s=${season}&e=${episode}`
      : `https://player.smashy.stream/movie/${tmdb}`;
    const smashyStreams = await scrapeStreams(smashyUrl, 'SmashyStream');
    allStreams.push(...smashyStreams);
  } catch(e) {}

  // ── Source 4: autoembed ──────────────────────────────────────────────────
  try {
    const autoUrl = isTV
      ? `https://autoembed.co/tv/tmdb/${tmdb}-${season}-${episode}`
      : `https://autoembed.co/movie/tmdb/${tmdb}`;
    const autoStreams = await scrapeStreams(autoUrl, 'AutoEmbed');
    allStreams.push(...autoStreams);
  } catch(e) {}

  // ── Source 5: 2embed ─────────────────────────────────────────────────────
  try {
    const embedUrl = isTV
      ? `https://www.2embed.cc/embedtv/${tmdb}&s=${season}&e=${episode}`
      : `https://www.2embed.cc/embed/${tmdb}`;
    const embedStreams = await scrapeStreams(embedUrl, '2Embed');
    allStreams.push(...embedStreams);
  } catch(e) {}

  // ── If no direct streams found, return embed fallbacks ───────────────────
  if (allStreams.length === 0) {
    allStreams = isTV ? [
      { url: `https://vidsrc.to/embed/tv/${tmdb}/${season}/${episode}`,            quality: 'Auto',  provider: 'VidSrc',       direct: false },
      { url: `https://vidsrc.me/embed/tv?tmdb=${tmdb}&season=${season}&episode=${episode}`, quality: '1080p', provider: 'VidSrc.me',    direct: false },
      { url: `https://player.smashy.stream/tv/${tmdb}?s=${season}&e=${episode}`,   quality: '1080p', provider: 'SmashyStream', direct: false },
      { url: `https://autoembed.co/tv/tmdb/${tmdb}-${season}-${episode}`,          quality: 'Auto',  provider: 'AutoEmbed',    direct: false },
      { url: `https://embed.su/embed/tv/${tmdb}/${season}/${episode}`,             quality: '720p',  provider: 'EmbedSu',      direct: false },
    ] : [
      { url: `https://vidsrc.to/embed/movie/${tmdb}`,         quality: 'Auto',  provider: 'VidSrc',       direct: false },
      { url: `https://vidsrc.me/embed/movie?tmdb=${tmdb}`,    quality: '1080p', provider: 'VidSrc.me',    direct: false },
      { url: `https://player.smashy.stream/movie/${tmdb}`,    quality: '1080p', provider: 'SmashyStream', direct: false },
      { url: `https://autoembed.co/movie/tmdb/${tmdb}`,       quality: 'Auto',  provider: 'AutoEmbed',    direct: false },
      { url: `https://embed.su/embed/movie/${tmdb}`,          quality: '720p',  provider: 'EmbedSu',      direct: false },
      { url: `https://rivestream.live/embed?type=movie&id=${tmdb}`, quality: '1080p', provider: 'Rive', direct: false },
    ];
  }

  // Sort: direct streams first, then by quality
  const qualityOrder = { '1080p': 0, '720p': 1, '480p': 2, '360p': 3, 'Auto': 4 };
  allStreams.sort((a, b) => {
    if (a.direct !== b.direct) return a.direct ? -1 : 1;
    return (qualityOrder[a.quality] ?? 5) - (qualityOrder[b.quality] ?? 5);
  });

  // Deduplicate
  const seen = new Set();
  const unique = allStreams.filter(s => {
    if (seen.has(s.url)) return false;
    seen.add(s.url);
    return true;
  });

  res.json({ streams: unique, count: unique.length });
});

// ── SUBTITLE PROXY: GET /subtitles?tmdb=ID&type=movie|tv&title=TITLE ────────
app.get('/subtitles', async (req, res) => {
  const { imdb, title, type = 'movie', season, episode } = req.query;
  const OS_KEY = process.env.OS_API_KEY || 'SDCrPsHis4FdWeJdkMEev9BV7UPzy4Ky';

  try {
    const params = new URLSearchParams({
      languages: 'en',
      ...(imdb  ? { imdb_id: imdb.replace('tt','') } : { query: title || '' }),
      ...(type === 'tv' ? { type: 'episode', season_number: season, episode_number: episode } : { type: 'movie' }),
    });

    const searchRes = await axios.get(`https://api.opensubtitles.com/api/v1/subtitles?${params}`, {
      headers: {
        'Api-Key': OS_KEY,
        'Content-Type': 'application/json',
        'User-Agent': 'CinemaVault v1.0',
      },
    });

    const best = searchRes.data?.data?.[0];
    if (!best) return res.json({ subtitles: null, message: 'No subtitles found' });

    const dlRes = await axios.post('https://api.opensubtitles.com/api/v1/download', {
      file_id: best.attributes.files[0].file_id,
    }, {
      headers: {
        'Api-Key': OS_KEY,
        'Content-Type': 'application/json',
        'User-Agent': 'CinemaVault v1.0',
      },
    });

    const srtUrl = dlRes.data?.link;
    if (!srtUrl) return res.json({ subtitles: null, message: 'Download failed' });

    // Fetch and return the actual SRT content
    const srtRes = await axios.get(srtUrl);
    res.set('Content-Type', 'text/plain');
    res.send(srtRes.data);

  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

// ── HEALTH CHECK ─────────────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({ status: 'CinemaVault Proxy running', version: '1.0' });
});

app.listen(PORT, () => console.log(`CinemaVault proxy running on port ${PORT}`));
