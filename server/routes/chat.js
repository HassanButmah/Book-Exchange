const express = require('express');
const router = express.Router();
const pool = require('../db');

/** Per-client last book id (for follow-ups like "هل متوفر؟") — always re-fetched live from DB */
const lastBookByClient = new Map();

function clientKey(req) {
    return req.ip || req.headers['x-forwarded-for'] || 'anon';
}

function conditionLabel(condition) {
    if (condition === 'New') return 'جديد';
    if (condition === 'Used') return 'مستعمل';
    return condition || 'غير محدد';
}

/** Live availability text from current DB row */
function availabilityInfo(book) {
    const status = book.status || (book.is_available ? 'available' : 'unavailable');
    const visible = book.is_visible !== false;

    if (status === 'available' && visible && book.is_available !== false) {
        return {
            available: true,
            short: 'متوفر',
            sentence: `موجود ومتوفر للتبادل`,
        };
    }
    if (status === 'reserved') {
        return {
            available: false,
            short: 'محجوز',
            sentence: `موجود لكنه محجوز حالياً`,
        };
    }
    return {
        available: false,
        short: 'غير متوفر',
        sentence: `غير متوفر حالياً (مش ظاهر للتبادل)`,
    };
}

function formatBookLine(book) {
    const av = availabilityInfo(book);
    return `«${book.title}» — ${av.short} — صاحب الحساب: ${book.owner_name} — الحالة: ${conditionLabel(book.condition)}`;
}

async function fetchBookById(id) {
    const result = await pool.query(
        `SELECT
            b.id, b.title, b.description, b.condition,
            b.is_available, b.status, b.is_visible,
            u.name AS owner_name
         FROM books b
         JOIN users u ON u.id = b.owner_id
         WHERE b.id = $1`,
        [id]
    );
    return result.rows[0] || null;
}

async function searchBooksLive(searchText, limit = 5) {
    const q = `%${searchText.trim()}%`;
    const result = await pool.query(
        `SELECT
            b.id, b.title, b.description, b.condition,
            b.is_available, b.status, b.is_visible,
            u.name AS owner_name
         FROM books b
         JOIN users u ON u.id = b.owner_id
         WHERE b.title ILIKE $1 OR b.description ILIKE $1
         ORDER BY
            CASE WHEN b.is_visible = TRUE AND b.status = 'available' THEN 0
                 WHEN b.is_visible = TRUE THEN 1
                 ELSE 2 END,
            b.created_at DESC
         LIMIT $2`,
        [q, limit]
    );
    return result.rows;
}

async function listAvailableBooks(limit = 8) {
    const result = await pool.query(
        `SELECT
            b.id, b.title, b.description, b.condition,
            b.is_available, b.status, b.is_visible,
            u.name AS owner_name
         FROM books b
         JOIN users u ON u.id = b.owner_id
         WHERE b.is_visible = TRUE
           AND b.status = 'available'
           AND b.is_available = TRUE
         ORDER BY b.created_at DESC
         LIMIT $1`,
        [limit]
    );
    return result.rows;
}

function fallbackParse(message) {
    const msg = message.trim();
    const lower = msg.toLowerCase();

    const listHints = ['شو الكتب', 'ما هي الكتب', 'قائمة الكتب', 'الكتب المتوفرة', 'كتب متوفرة', 'احدث الكتب', 'أحدث الكتب', 'list books'];
    if (listHints.some((h) => lower.includes(h) || msg.includes(h))) {
        return { intent: 'LIST', book: '' };
    }

    let intent = 'SEARCH';
    if (/صاحب|مالك|مين عندو|مين عنده|لمن|منو صاحب|whose|owner/i.test(msg)) intent = 'OWNER';
    else if (/متاح|متوفر|موجود|مش موجود|غير متوفر|محجوز|available|exist/i.test(msg)) intent = 'AVAILABILITY';
    else if (/حالة|جديد|مستعمل|condition/i.test(msg)) intent = 'CONDITION';

    let book = '';
    const patterns = [
        /كتاب\s+["«]?(.+?)["»]?\s*$/i,
        /كتاب\s+(.+?)(?:\s*\?|\s*؟|$)/i,
        /(?:عن|حول)\s+["«]?(.+?)["»]?(?:\s*\?|\s*؟|$)/i,
        /["«](.+?)["»]/,
    ];
    for (const p of patterns) {
        const m = msg.match(p);
        if (m && m[1] && m[1].trim().length > 1) {
            book = m[1].trim().replace(/[؟?!.]+$/, '').trim();
            break;
        }
    }

    const followUps = ['متاح', 'متوفر', 'موجود', 'مش موجود', 'غير متوفر', 'صاحبه', 'المالك', 'حالته', 'حالة', 'محجوز', 'هل متاح', 'هل متوفر'];
    if (followUps.some((w) => lower === w || msg === w || lower === w + '?' || msg === w + '؟')) {
        book = '';
    }

    const offTopic = /طقس|سياسة|رياضة|طبخ|برمجة عامة|weather|joke|نكتة/i.test(msg);
    if (offTopic && !book) intent = 'OTHER';

    return { intent, book };
}

async function parseIntent(message, groqApiKey) {
    if (!groqApiKey) return fallbackParse(message);

    try {
        const llmResponse = await fetch(
            'https://api.groq.com/openai/v1/chat/completions',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${groqApiKey}`,
                },
                body: JSON.stringify({
                    model: 'llama-3.3-70b-versatile',
                    messages: [{
                        role: 'user',
                        content: `أنت مصنّف نوايا لمنصة تبادل كتب جامعية فقط.
استخرج JSON فقط (بدون نص إضافي):

{
  "intent": "OWNER|AVAILABILITY|CONDITION|SEARCH|LIST|OTHER",
  "book": "اسم الكتاب أو فارغ"
}

القواعد:
- OWNER: من صاحب الكتاب / اسم الحساب
- AVAILABILITY: موجود، مش موجود، متوفر، مش متوفر، محجوز، متاح
- CONDITION: جديد أو مستعمل
- SEARCH: هل يوجد كتاب معيّن / معلومات عامة عن كتاب
- LIST: قائمة الكتب المتوفرة أو أحدث الكتب
- OTHER: أي سؤال خارج نطاق الكتب في المنصة
- إذا السؤال متابعة بدون اسم كتاب (مثل: هل متوفر؟) اترك book فارغاً

رسالة المستخدم:
${message}`,
                    }],
                    temperature: 0.1,
                    max_tokens: 150,
                }),
            }
        );

        const llmData = await llmResponse.json();
        if (!llmResponse.ok) return fallbackParse(message);

        const responseText = llmData.choices?.[0]?.message?.content || '';
        const clean = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(clean);

        if (!parsed.intent) return fallbackParse(message);

        const followUpWords = ['متاح', 'متوفر', 'موجود', 'مش موجود', 'صاحبه', 'المالك', 'حالته', 'حالة', 'محجوز', 'هو', 'هذا'];
        let book = (parsed.book || '').trim();
        if (book && followUpWords.includes(book.toLowerCase())) book = '';

        return { intent: parsed.intent, book };
    } catch (err) {
        console.error('Intent parse error:', err.message);
        return fallbackParse(message);
    }
}

function answerForBook(book, intent) {
    const av = availabilityInfo(book);

    if (intent === 'OWNER') {
        return `👤 صاحب كتاب «${book.title}» هو: ${book.owner_name} (اسم الحساب على المنصة).`;
    }

    if (intent === 'AVAILABILITY') {
        if (av.available) {
            return `✅ نعم، كتاب «${book.title}» ${av.sentence}. صاحب الحساب: ${book.owner_name}.`;
        }
        return `❌ كتاب «${book.title}» ${av.sentence}. صاحب الحساب: ${book.owner_name}.`;
    }

    if (intent === 'CONDITION') {
        return `📖 حالة كتاب «${book.title}»: ${conditionLabel(book.condition)}. التوفر: ${av.short}. صاحب الحساب: ${book.owner_name}.`;
    }

    // SEARCH / default book info
    return `📚 كتاب «${book.title}»: ${av.sentence}. صاحب الحساب: ${book.owner_name}. الحالة: ${conditionLabel(book.condition)}.`;
}

router.post('/', async (req, res) => {
    try {
        const { message } = req.body;
        if (!message || !String(message).trim()) {
            return res.json({ reply: 'يرجى كتابة رسالة عن كتاب في المنصة.' });
        }

        const key = clientKey(req);
        const groqApiKey = process.env.GROQ_API_KEY;
        const { intent, book: bookQuery } = await parseIntent(String(message), groqApiKey);

        console.log('[chat]', { intent, bookQuery, client: key });

        // Off-topic — books domain only
        if (intent === 'OTHER' && !bookQuery) {
            return res.json({
                reply: '🤖 أقدر أساعدك فقط ضمن منصة تبادل الكتب: هل الكتاب موجود/متوفر، ومن صاحب الحساب. مثال: «هل كتاب Operating Systems متوفر؟» أو «من صاحب كتاب Database؟»',
            });
        }

        // Live list of available books
        if (intent === 'LIST') {
            const books = await listAvailableBooks(8);
            if (!books.length) {
                return res.json({ reply: '📚 لا توجد كتب متوفرة حالياً في المنصة.' });
            }
            lastBookByClient.set(key, books[0].id);
            const lines = books.map((b, i) => `${i + 1}. ${formatBookLine(b)}`).join('\n');
            return res.json({
                reply: `📚 أحدث الكتب المتوفرة الآن (بيانات مباشرة):\n${lines}`,
            });
        }

        // Follow-up on last book — always re-fetch live
        if (!bookQuery) {
            const lastId = lastBookByClient.get(key);
            if (lastId) {
                const live = await fetchBookById(lastId);
                if (live) {
                    return res.json({ reply: answerForBook(live, intent === 'OTHER' ? 'SEARCH' : intent) });
                }
                lastBookByClient.delete(key);
            }
            return res.json({
                reply: '🤖 حدّد اسم الكتاب من فضلك. مثال: «هل كتاب Operating Systems متوفر؟» أو «من صاحب كتاب Web Development؟»',
            });
        }

        // Live search — includes newly added books
        const matches = await searchBooksLive(bookQuery, 5);

        if (!matches.length) {
            return res.json({
                reply: `📚 لم أجد كتاباً باسم «${bookQuery}» في المنصة حالياً (مش موجود في البيانات الحية). جرّب اسماً أقرب أو اسأل: «شو الكتب المتوفرة؟»`,
            });
        }

        lastBookByClient.set(key, matches[0].id);

        if (matches.length === 1) {
            return res.json({ reply: answerForBook(matches[0], intent === 'OTHER' ? 'SEARCH' : intent) });
        }

        // Multiple matches — live summary
        const lines = matches.map((b, i) => `${i + 1}. ${formatBookLine(b)}`).join('\n');
        const primary = answerForBook(matches[0], intent === 'OTHER' ? 'SEARCH' : intent);
        return res.json({
            reply: `${primary}\n\nوجدت أيضاً نتائج أخرى (بيانات مباشرة):\n${lines}`,
        });
    } catch (err) {
        console.error('CHAT ERROR:', err);
        return res.json({
            reply: '🤖 معذرة، حدث خطأ أثناء جلب بيانات الكتب. حاول مرة أخرى.',
        });
    }
});

module.exports = router;
