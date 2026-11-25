'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { MailIcon } from './MailIcon';

const RESEND_COOLDOWN = 60;
const EASE = [0.23, 1, 0.32, 1] as const;

const RefreshIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 11a8 8 0 0 0-14.9-3.9M4 5v4h4" />
    <path d="M4 13a8 8 0 0 0 14.9 3.9M20 19v-4h-4" />
  </svg>
);
const LogoutIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
    <path d="M10 16l-4-4 4-4M6 12h10" />
  </svg>
);
const CheckIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.4, ease: EASE }} />
  </svg>
);

/** The screen of an account whose email is not confirmed yet: what to do, a new link, a re-check, a way out. */
export function VerifyEmailWait({ email }: { email: string }) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'failed'>('idle');
  const [cooldown, setCooldown] = useState(0);
  const [check, setCheck] = useState<'idle' | 'checking' | 'pending'>('idle');
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function resend() {
    setState('busy');
    try {
      const res = await fetch('/api/auth/resend-verification', { method: 'POST' });
      const body = await res.json().catch(() => null);
      const ok = res.ok && body?.sent;
      setState(ok ? 'sent' : 'failed');
      if (ok) setCooldown(RESEND_COOLDOWN);
    } catch {
      setState('failed');
    }
  }

  function recheck() {
    setCheck('checking');
    router.refresh(); // a confirmed account is redirected to the dashboard by the page itself
    setTimeout(() => setCheck('pending'), 1400);
  }

  async function logout() {
    setLeaving(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  const item = (i: number) =>
    reduce ? {} : { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.45, delay: 0.15 + i * 0.07, ease: EASE } };
  const press = reduce ? {} : { whileHover: { y: -2 }, whileTap: { scale: 0.97 } };
  const resendLocked = state === 'busy' || cooldown > 0;

  return (
    <div className="login-card verify-wait">
      <div className="verify-head">
        <MailIcon unread />
        <motion.h2 {...item(0)}>يُرجى تأكيد بريدك الإلكتروني</motion.h2>
        <motion.p {...item(1)}>أرسلنا رابط التأكيد إلى</motion.p>
        <motion.b dir="ltr" className="verify-email" {...item(2)}>{email}</motion.b>
        <motion.p {...item(3)}>افتح الرسالة واضغط زر «تأكيد البريد الإلكتروني» لتفعيل حسابك والدخول إلى لوحة التحكم.</motion.p>
      </div>

      <motion.p className="otp-hint" {...item(4)}>لم تصلك الرسالة؟ تحقّق من مجلد الرسائل غير المرغوب فيها (Spam)، أو اطلب رابطًا جديدًا.</motion.p>

      <motion.div {...item(5)}>
        <motion.button type="button" className="primary verify-resend" onClick={resend} disabled={resendLocked} {...(resendLocked ? {} : press)}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={state === 'sent' ? 'sent' : state === 'busy' ? 'busy' : 'idle'}
              className="verify-btn-label"
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
            >
              {state === 'busy' ? (
                <>جارٍ الإرسال…</>
              ) : state === 'sent' ? (
                <>
                  <CheckIcon /> تم إرسال رابط جديد
                </>
              ) : (
                <>إعادة إرسال رابط التأكيد</>
              )}
            </motion.span>
          </AnimatePresence>
        </motion.button>
      </motion.div>

      <AnimatePresence>
        {cooldown > 0 && (
          <motion.p key="cd" className="verify-status" role="status" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            يمكنك طلب رابط آخر بعد {cooldown} ثانية.
          </motion.p>
        )}
        {state === 'failed' && (
          <motion.p key="fail" className="error" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            تعذّر إرسال الرسالة حاليًا. يُرجى المحاولة بعد قليل.
          </motion.p>
        )}
      </AnimatePresence>

      <motion.div className="verify-actions" {...item(6)}>
        <motion.button type="button" className="verify-action" onClick={recheck} disabled={check === 'checking' || leaving} {...press}>
          <motion.span
            className="verify-action-icon"
            animate={check === 'checking' && !reduce ? { rotate: 360 } : { rotate: 0 }}
            transition={check === 'checking' ? { duration: 0.8, repeat: Infinity, ease: 'linear' } : { duration: 0.3 }}
          >
            <RefreshIcon />
          </motion.span>
          {check === 'checking' ? 'جارٍ التحقق…' : 'لقد أكّدتُ بريدي'}
        </motion.button>
        <motion.button type="button" className="verify-action verify-action-out" onClick={logout} disabled={leaving} {...press}>
          <span className="verify-action-icon">
            <LogoutIcon />
          </span>
          {leaving ? 'جارٍ الخروج…' : 'تسجيل الخروج'}
        </motion.button>
      </motion.div>

      <AnimatePresence>
        {check === 'pending' && (
          <motion.p key="pending" className="verify-status" role="status" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            لم يُؤكَّد البريد بعد. يُرجى فتح الرابط المرسل إليك ثم المحاولة مرة أخرى.
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
