/** What the reps keep writing, grouped: each theme is a list of stems found in the notes. */
export const NOTE_THEMES = [
  { key: 'price', label: 'السعر / الفلوس', stems: ['سعر', 'غالي', 'غاليه', 'فلوس', 'تكلف', 'تكلفة', 'ثمن', 'خصم', 'تقسيط', 'اقساط', 'أقساط', 'ميزانية', 'مبلغ'] },
  { key: 'distance', label: 'المسافة / المكان', stems: ['بعيد', 'مسافة', 'مكان', 'عنوان', 'منطقة', 'محافظة', 'مواصلات', 'بعيده'] },
  { key: 'thinking', label: 'بيفكر / مؤجّل', stems: ['يفكر', 'هيفكر', 'بيفكر', 'تفكير', 'بعدين', 'مؤجل', 'مأجل', 'هيرجع', 'هترجع', 'يرجع', 'لسه', 'مش دلوقتي', 'الشهر الجاي', 'بعد'] },
  { key: 'busy', label: 'مشغول / ظروف', stems: ['مشغول', 'مشغوله', 'ظروف', 'سفر', 'مسافر', 'شغل', 'امتحان', 'مريض'] },
  { key: 'no_answer', label: 'مش بيرد / مقفول', stems: ['مردش', 'مبيردش', 'مقفول', 'مغلق', 'لا يرد', 'مش بيرد', 'رنين', 'مفصول', 'خارج الخدمة'] },
  { key: 'whatsapp', label: 'بيتواصل واتساب', stems: ['واتس', 'واتساب', 'رساله', 'رسالة', 'بعت', 'بعتله', 'بعتلها'] },
  { key: 'other_clinic', label: 'عيادة تانية / جهة تانية', stems: ['عيادة تانية', 'دكتور تاني', 'مكان تاني', 'عند دكتور', 'بيتعالج', 'كشف عند'] },
  { key: 'booking', label: 'حجز / معاد', stems: ['حجز', 'معاد', 'ميعاد', 'موعد', 'هيجي', 'هتيجي', 'جاي', 'جايه', 'هيحضر'] },
  { key: 'service_ortho', label: 'تقويم', stems: ['تقويم'] },
  { key: 'service_whitening', label: 'تبييض', stems: ['تبييض', 'تبيض', 'بلاش', 'هوليود'] },
  { key: 'service_implant', label: 'زراعة', stems: ['زراع', 'زرع'] },
  { key: 'service_filling', label: 'حشو / علاج جذور', stems: ['حشو', 'عصب', 'جذور'] },
  { key: 'service_cleaning', label: 'تنضيف / جير', stems: ['تنضيف', 'تنظيف', 'جير'] },
  { key: 'kids', label: 'أطفال', stems: ['طفل', 'ابن', 'ابني', 'بنتي', 'ابنها', 'بنتها', 'سنة', 'سنين', 'عيال'] },
  { key: 'not_needed', label: 'مش محتاج', stems: ['مش محتاج', 'مش عايز', 'مش عايزة', 'مش عاوز', 'اتعالج', 'خلص', 'مش مهتم'] },
];

const STOP_WORDS = new Set(
  'في من على الى إلى عن مع هو هي هم انا أنا انت إنت احنا هما ده دي دول ال و او أو ثم لكن بس علشان عشان لان لأن اللي الذي التي كان كانت يكون مش لا لم لن ما هذا هذه ذلك تلك كل بعض غير حتى قد لو اذا إذا ان أن إن يا ايه إيه ازاي إزاي فين امتى إمتى كام كده كدا بتاع بتاعة بتاعت ليه اه أه اي أي حد واحد واحدة الساعه الساعة النهارده النهاردة بكره بكرة امبارح اليوم يوم ايام أيام'.split(/\s+/),
);

export interface NotesSummary {
  total: number;
  themes: { key: string; label: string; count: number; examples: string[] }[];
  topWords: { word: string; n: number }[];
  samples: string[];
}

/** A run of notes, counted: themes (with an example each), the words that recur, samples. */
export function summariseNotes(notes: unknown[]): NotesSummary {
  const clean = notes.map((n) => String(n || '').trim()).filter((n) => n.length >= 3);
  const themes = NOTE_THEMES.map((t) => ({ key: t.key, label: t.label, count: 0, examples: [] as string[] }));
  const words = new Map<string, number>();
  for (const note of clean) {
    const lower = note.toLowerCase();
    NOTE_THEMES.forEach((t, i) => {
      if (t.stems.some((s) => lower.includes(s))) {
        themes[i].count += 1;
        if (themes[i].examples.length < 2) themes[i].examples.push(note.slice(0, 140));
      }
    });
    for (const raw of lower.split(/[^\p{L}\p{N}]+/u)) {
      const w = raw.replace(/^(و|ف|ب|ل|ك|ال|لل|وال|بال|فال)(?=.{3})/u, '');
      if (w.length < 3 || STOP_WORDS.has(w) || STOP_WORDS.has(raw) || /^\d+$/.test(w)) continue;
      words.set(w, (words.get(w) || 0) + 1);
    }
  }
  return {
    total: clean.length,
    themes: themes.filter((t) => t.count > 0).sort((a, b) => b.count - a.count),
    topWords: [...words.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([word, n]) => ({ word, n })),
    samples: clean.slice(0, 8).map((n) => n.slice(0, 160)),
  };
}
