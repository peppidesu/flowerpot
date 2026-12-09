//! Per-connection rate limiting and cursor throttling. Pure logic with explicit clocks so it is unit-testable.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

/// Sliding-window limiter: at most `max` events in any `window`.
#[derive(Debug)]
pub struct RateLimiter {
    max: usize,
    window: Duration,
    hits: VecDeque<Instant>,
}

impl RateLimiter {
    pub fn new(max: usize, window: Duration) -> Self {
        Self { max, window, hits: VecDeque::with_capacity(max) }
    }

    /// Record an attempt at `now`; returns whether it is allowed. Rejected attempts are not counted.
    pub fn check(&mut self, now: Instant) -> bool {
        while let Some(&front) = self.hits.front() {
            if now.saturating_duration_since(front) >= self.window {
                self.hits.pop_front();
            } else {
                break;
            }
        }
        if self.hits.len() < self.max {
            self.hits.push_back(now);
            true
        } else {
            false
        }
    }
}

/// Leading + trailing edge throttle for cursor positions: the first sample goes out immediately, samples
/// arriving within `interval` are coalesced and the *latest* one is emitted when the interval elapses, so a
/// cursor that stops moving always ends up at its final position.
#[derive(Debug)]
pub struct CursorThrottle {
    interval: Duration,
    last_emit: Option<Instant>,
    pending: Option<(f64, f64)>,
}

impl CursorThrottle {
    pub fn new(interval: Duration) -> Self {
        Self { interval, last_emit: None, pending: None }
    }

    /// Offer a new position. Returns `Some` if it should be relayed right now.
    pub fn offer(&mut self, now: Instant, x: f64, y: f64) -> Option<(f64, f64)> {
        match self.last_emit {
            Some(t) if now.saturating_duration_since(t) < self.interval => {
                self.pending = Some((x, y));
                None
            }
            _ => {
                self.last_emit = Some(now);
                self.pending = None;
                Some((x, y))
            }
        }
    }

    /// When the pending (coalesced) sample becomes due, if any.
    pub fn deadline(&self) -> Option<Instant> {
        self.pending.and(self.last_emit).map(|t| t + self.interval)
    }

    /// Take the pending sample if it is due at `now`.
    pub fn take_due(&mut self, now: Instant) -> Option<(f64, f64)> {
        let due = self.deadline()?;
        if now >= due {
            self.last_emit = Some(now);
            self.pending.take()
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rate_limiter_window() {
        let t0 = Instant::now();
        let mut rl = RateLimiter::new(3, Duration::from_secs(10));
        assert!(rl.check(t0));
        assert!(rl.check(t0 + Duration::from_secs(1)));
        assert!(rl.check(t0 + Duration::from_secs(2)));
        assert!(!rl.check(t0 + Duration::from_secs(3)));
        assert!(!rl.check(t0 + Duration::from_secs(9)));
        // first hit expires at t0+10s; rejected attempts did not extend the window
        assert!(rl.check(t0 + Duration::from_secs(10)));
        assert!(!rl.check(t0 + Duration::from_secs(10)));
        assert!(rl.check(t0 + Duration::from_secs(11)));
    }

    #[test]
    fn cursor_throttle_leading_and_trailing() {
        let t0 = Instant::now();
        let ms = Duration::from_millis;
        let mut th = CursorThrottle::new(ms(33));
        assert_eq!(th.offer(t0, 0.1, 0.1), Some((0.1, 0.1)));
        assert_eq!(th.deadline(), None);
        assert_eq!(th.offer(t0 + ms(5), 0.2, 0.2), None);
        assert_eq!(th.offer(t0 + ms(10), 0.3, 0.3), None);
        assert_eq!(th.deadline(), Some(t0 + ms(33)));
        assert_eq!(th.take_due(t0 + ms(20)), None);
        // trailing edge emits the latest sample only
        assert_eq!(th.take_due(t0 + ms(33)), Some((0.3, 0.3)));
        assert_eq!(th.deadline(), None);
        // after a quiet period, the next sample is immediate again
        assert_eq!(th.offer(t0 + ms(500), 0.9, 0.9), Some((0.9, 0.9)));
    }

    #[test]
    fn cursor_throttle_caps_rate() {
        let t0 = Instant::now();
        let mut th = CursorThrottle::new(Duration::from_millis(33));
        let mut emitted = 0;
        for i in 0..1000u64 {
            let now = t0 + Duration::from_millis(i); // 1000 samples/s for one second
            if th.offer(now, 0.5, 0.5).is_some() || th.take_due(now).is_some() {
                emitted += 1;
            }
        }
        assert!((28..=32).contains(&emitted), "emitted {emitted}");
    }
}
