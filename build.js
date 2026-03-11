const fs = require('fs');
const path = require('path');

const TRUTHS_DIR = 'C:\\Obsidian\\Zane Dizon\\5 Nexus\\Knowledge Bases\\Biblical Knowledge\\Truths';
const BIBLE_DIR = 'C:\\Obsidian\\Zane Dizon\\5 Nexus\\Bible';
const OUTPUT_FILE = path.join(__dirname, 'data.json');

// Pre-index all Bible verse files for fast lookup
const verseFileIndex = {}; // key: filename without .md, value: { fullPath, book }
function indexBibleFiles() {
  console.log('Indexing Bible verse files...');
  const books = fs.readdirSync(BIBLE_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name);

  for (const book of books) {
    const bookPath = path.join(BIBLE_DIR, book);
    try {
      const files = fs.readdirSync(bookPath).filter(f => f.endsWith('.md'));
      for (const file of files) {
        const key = file.replace('.md', '');
        verseFileIndex[key] = { fullPath: path.join(bookPath, file), book };
      }
    } catch (e) { /* skip */ }
  }
  console.log(`Indexed ${Object.keys(verseFileIndex).length} verse files across ${books.length} books`);
}

// Parse a verse filename into citation parts
// "Acts 1, 8 NKJV" -> { citation: "Acts 1:8", translation: "NKJV", book: "Acts" }
// "Acts 10, 32-33 & 44-45 & 47-48(a) MSG" -> { citation: "Acts 10:32-33, 44-45, 47-48a", translation: "MSG" }
// "Acts 2, 1 GNT & 2 & 4 NKJV" -> { citation: "Acts 2:1, 2, 4", translation: "GNT/NKJV" }
function parseVerseFilename(filename) {
  // Match: BookName Chapter, Verses Translation
  // Book name can have spaces/numbers (e.g., "I Corinthians", "Song of Solomon")
  const m = filename.match(/^(.+?)\s+(\d+),\s*(.+)$/);
  if (!m) return { citation: filename, translation: '', book: '' };

  const bookRaw = m[1];
  const chapter = m[2];
  let rest = m[3].trim();

  // Extract translation codes and verse refs
  // The last word(s) that are all-caps or known translation names are the translation
  // Handle complex cases like "1 GNT & 2 & 4 NKJV"
  const translations = new Set();
  const verseParts = [];

  // Split by &
  const segments = rest.split(/\s*&\s*/);
  for (const seg of segments) {
    // Each segment might be "32-33 MSG" or just "44-45" or "1 GNT"
    const parts = seg.trim().split(/\s+/);
    // Check if last part looks like a translation code (2-6 uppercase letters or known names)
    const lastPart = parts[parts.length - 1];
    if (parts.length > 1 && /^[A-Z]{2,6}$/.test(lastPart)) {
      translations.add(lastPart);
      verseParts.push(parts.slice(0, -1).join(' ').replace(/\(([a-z])\)/, '$1'));
    } else if (parts.length > 1 && /^(?:Moffatt|Lamsa|Knox|Phillips|Weymouth|Amplified|Living|Message)$/i.test(lastPart)) {
      translations.add(lastPart);
      verseParts.push(parts.slice(0, -1).join(' ').replace(/\(([a-z])\)/, '$1'));
    } else {
      verseParts.push(seg.trim().replace(/\(([a-z])\)/, '$1'));
    }
  }

  const verseStr = verseParts.join(', ');
  const citation = `${bookRaw} ${chapter}:${verseStr}`;
  const translation = [...translations].join('/') || '';

  return { citation, translation, book: '' }; // book set from folder
}

// Clean verse file content: strip inline citations, markdown formatting, source attributions
function cleanVerseContent(text) {
  if (!text) return '';
  return text
    // Remove source attribution lines like "(A Faithful Version. Accessed 28 November 2024 ...)"
    .replace(/^\s*\((?:[A-Z][\w\s]+(?:Version|Bible|Translation|Edition))[^)]*\)\s*$/gm, '')
    .replace(/^\s*\(Holy Bible[^)]*\)\s*$/gm, '')
    // Remove parenthetical citations: (John 3:16, NKJV), (Isaiah 1:15-16, NKJV)
    .replace(/\s*\([^)]*\d+:\d+[^)]*\)/g, '')
    // Remove trailing "— Book Ch:Vs Translation" lines
    .replace(/\s*[—–\-]+\s*(?:(?:I{1,3}|1|2|3)\s+)?[A-Z][a-z]+\.?(?:\s(?:of\s)?[A-Z][a-z]+\.?)*\s+\d+[:\d,\-\u2013\s]*[\w\s.()]*$/gm, '')
    // Remove standalone citation-only lines
    .replace(/^\s*(?:(?:I{1,3}|1|2|3)\s+)?[A-Z][a-z]+\.?\s+\d+:\d+[\w\s,.;:\-\u2013()]*$/gm, '')
    // Remove markdown bold/italic
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    // Remove blockquote markers
    .replace(/^>\s*/gm, '')
    // Remove leading verse numbers like "2 And do not..." or "13 The LORD..."
    .replace(/^\s*(\d{1,3})\s+/gm, '')
    // Clean up whitespace
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Scan TRU files for embedded verse links ![[...]]
function collectReferencedVerses() {
  console.log(`Scanning TRU files from: ${TRUTHS_DIR}`);
  const files = fs.readdirSync(TRUTHS_DIR).filter(f => f.endsWith('.md') && f.startsWith('TRU-'));
  console.log(`Found ${files.length} TRU files`);

  const referencedKeys = new Set();
  for (const file of files) {
    try {
      const content = fs.readFileSync(path.join(TRUTHS_DIR, file), 'utf-8');
      const matches = content.matchAll(/!\[\[(.*?)\]\]/g);
      for (const m of matches) {
        const linkName = m[1].split('|')[0].trim(); // handle aliases ![[name|alias]]
        if (verseFileIndex[linkName]) {
          referencedKeys.add(linkName);
        }
      }
    } catch (e) { /* skip */ }
  }

  console.log(`Found ${referencedKeys.size} unique verse references across TRU files`);
  return referencedKeys;
}

// Build a verse card from a verse file
function buildVerseCard(key) {
  const entry = verseFileIndex[key];
  if (!entry) return null;

  try {
    const raw = fs.readFileSync(entry.fullPath, 'utf-8').trim();
    const text = cleanVerseContent(raw);
    if (!text) return null;

    const parsed = parseVerseFilename(key);

    return {
      id: key,
      text,
      citation: parsed.citation,
      translation: parsed.translation,
      book: entry.book
    };
  } catch (e) {
    return null;
  }
}

// Parse YAML frontmatter from a TRU file
function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const yaml = m[1];
  const result = {};

  // Extract title
  const titleMatch = yaml.match(/^title:\s*["']?(.*?)["']?\s*$/m);
  if (titleMatch) result.title = titleMatch[1];

  // Extract tags as array
  const tagsSection = yaml.match(/^tags:\s*\r?\n((?:\s+-\s+.*\r?\n?)*)/m);
  if (tagsSection) {
    result.tags = tagsSection[1].match(/-\s+(.*)/g)?.map(t => t.replace(/^-\s+/, '').replace(/^["']|["']$/g, '').trim()) || [];
  }

  // Extract verse(s) - handle both singular and array forms
  // Prioritize singular 'verse:' as the primary verse when both exist
  const verseSingle = yaml.match(/^verse:\s*["']?(.*?)["']?\s*$/m);
  const versesSection = yaml.match(/^verses:\s*\r?\n((?:\s+-\s+.*\r?\n?)*)/m);
  if (verseSingle) {
    const arr = versesSection
      ? versesSection[1].match(/-\s+(.*)/g)?.map(v => v.replace(/^-\s+/, '').replace(/^["']|["']$/g, '').trim()) || []
      : [];
    result.verses = [verseSingle[1], ...arr.filter(v => v !== verseSingle[1])];
  } else if (versesSection) {
    result.verses = versesSection[1].match(/-\s+(.*)/g)?.map(v => v.replace(/^-\s+/, '').replace(/^["']|["']$/g, '').trim()) || [];
  }

  return result;
}

// Extract a markdown section by heading name(s)
function extractSection(content, headingNames) {
  for (const name of headingNames) {
    const re = new RegExp(`^##\\s+${name}\\s*\\r?\\n([\\s\\S]*?)(?=^##\\s|$(?!\\r?\\n))`, 'm');
    const m = content.match(re);
    if (m) return m[1].trim();
  }
  return '';
}

// Extract key points as array of strings
function extractKeyPoints(content) {
  const section = extractSection(content, ['Key Points']);
  if (!section) return [];
  return section.split(/\r?\n/)
    .filter(line => /^\s*[-*]\s+/.test(line))
    .map(line => line.replace(/^\s*[-*]\s+/, '').replace(/\*\*(.*?)\*\*/g, '$1').trim())
    .filter(Boolean);
}

// Extract inline blockquote verse text (for files without ![[]] embeds)
function extractBlockquoteVerse(content) {
  const section = extractSection(content, ['Verse\\(s\\)', 'Verses?', 'Biblical Basis']);
  if (!section) return '';
  const lines = section.split(/\r?\n/).filter(l => l.startsWith('>'));
  if (lines.length === 0) return '';
  return lines.map(l => l.replace(/^>\s*/, '')).join('\n').trim();
}

// Slugify a TRU filename into a stable ID
function slugify(str) {
  return str.toLowerCase()
    .replace(/^tru-\s*/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

// Build a TRU card from a TRU file
function buildTruCard(filePath, fileName) {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const fm = parseFrontmatter(raw);
    if (!fm.title) return null;

    // Get content after frontmatter
    const contentStart = raw.indexOf('---', raw.indexOf('---') + 3);
    const content = contentStart >= 0 ? raw.slice(contentStart + 3) : raw;

    // Extract truth explanation and key points
    const truth = extractSection(content, ['Truth', 'Explanation'])
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/\*(.*?)\*/g, '$1')
      .trim();
    const keyPoints = extractKeyPoints(content);

    // Find the first embedded verse link
    const embedMatch = content.match(/!\[\[(.*?)\]\]/);
    let verseText = '';
    let citation = '';
    let translation = '';
    let book = '';

    if (embedMatch) {
      const linkName = embedMatch[1].split('|')[0].trim();
      const entry = verseFileIndex[linkName];
      if (entry) {
        const verseRaw = fs.readFileSync(entry.fullPath, 'utf-8').trim();
        verseText = cleanVerseContent(verseRaw);
        const parsed = parseVerseFilename(linkName);
        citation = parsed.citation;
        translation = parsed.translation;
        book = entry.book;
      }
    }

    // Fallback: try blockquote verse text if no embed resolved
    if (!verseText) {
      verseText = cleanVerseContent(extractBlockquoteVerse(content));
      // Try to get citation from YAML verses field
      if (fm.verses && fm.verses.length > 0) {
        citation = fm.verses[0];
      }
    }

    // Skip if we have no verse at all
    if (!verseText && !citation) return null;

    return {
      id: 'tru-' + slugify(fileName.replace('.md', '')),
      title: fm.title,
      truth,
      keyPoints,
      verseText: verseText || '',
      citation,
      translation,
      book,
      tags: fm.tags || []
    };
  } catch (e) {
    return null;
  }
}

// Build all TRU cards
function buildAllTruCards() {
  console.log(`\nBuilding TRU cards from: ${TRUTHS_DIR}`);
  const files = fs.readdirSync(TRUTHS_DIR).filter(f => f.endsWith('.md') && f.startsWith('TRU-'));
  const truCards = [];
  let truSkipped = 0;

  for (const file of files) {
    const card = buildTruCard(path.join(TRUTHS_DIR, file), file);
    if (card) {
      truCards.push(card);
    } else {
      truSkipped++;
    }
  }

  // Sort alphabetically by title
  truCards.sort((a, b) => a.title.localeCompare(b.title));

  console.log(`Built ${truCards.length} TRU cards (${truSkipped} skipped)`);
  return truCards;
}

// Canonical Bible book order
const BOOK_ORDER = [
  'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy',
  'Joshua', 'Judges', 'Ruth', 'I Samuel', 'II Samuel',
  'I Kings', 'II Kings', 'I Chronicles', 'II Chronicles',
  'Ezra', 'Nehemiah', 'Esther', 'Job', 'Psalms', 'Proverbs',
  'Ecclesiastes', 'Song of Solomon', 'Isaiah', 'Jeremiah', 'Lamentations',
  'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos',
  'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk',
  'Zephaniah', 'Haggai', 'Zechariah', 'Malachi',
  'Matthew', 'Mark', 'Luke', 'John', 'Acts',
  'Romans', 'I Corinthians', 'II Corinthians', 'Galatians', 'Ephesians',
  'Philippians', 'Colossians', 'I Thessalonians', 'II Thessalonians',
  'I Timothy', 'II Timothy', 'Titus', 'Philemon', 'Hebrews',
  'James', 'I Peter', 'II Peter', 'I John', 'II John',
  'III John', 'Jude', 'Revelation'
];

// --- Main ---
indexBibleFiles();
const referencedKeys = collectReferencedVerses();

const verseCards = [];
let skipped = 0;
for (const key of referencedKeys) {
  const card = buildVerseCard(key);
  if (card) {
    verseCards.push(card);
  } else {
    skipped++;
  }
}

verseCards.sort((a, b) => {
  const ai = BOOK_ORDER.indexOf(a.book);
  const bi = BOOK_ORDER.indexOf(b.book);
  return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
});

const truCards = buildAllTruCards();

// Stats
const books = new Set(verseCards.map(c => c.book));
const translations = new Set(verseCards.filter(c => c.translation).map(c => c.translation));
console.log(`\nVerse cards: ${verseCards.length} (${skipped} skipped)`);
console.log(`TRU cards: ${truCards.length}`);
console.log(`Books: ${books.size}`);
console.log(`Translations: ${translations.size} (${[...translations].join(', ')})`);

const output = { verseCards, truCards };
fs.writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 0));
console.log(`Written to ${OUTPUT_FILE} (${(fs.statSync(OUTPUT_FILE).size / 1024).toFixed(0)} KB)`);
