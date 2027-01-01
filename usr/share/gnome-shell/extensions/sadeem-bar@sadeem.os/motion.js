// motion.js - Unified GPU-accelerated motion primitives & keyed FLIP reconciliation for Sadeem Bar
// Timings: show 260ms (EASE_OUT_QUINT), hide 180ms (EASE_IN_QUAD), width/shape morph 360ms (EASE_OUT_QUINT).
// Zero idle timers; respects St.Settings.get().enable_animations; always calls remove_all_transitions() from current state.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

export const SHOW_DURATION_MS = 260;
export const HIDE_DURATION_MS = 180;
export const MORPH_DURATION_MS = 360;

export const SHOW_MODE = Clutter.AnimationMode.EASE_OUT_QUINT;
export const HIDE_MODE = Clutter.AnimationMode.EASE_IN_QUAD;
export const MORPH_MODE = Clutter.AnimationMode.EASE_OUT_QUINT;
export const ADD_BOUNCE_MODE = Clutter.AnimationMode.EASE_OUT_BACK;

let _animationsOverride = null;

/**
 * Optional override for headless tests; pass null to defer to St.Settings.
 */
export function setAnimationsOverrideForTest(enabledOrNull) {
    _animationsOverride = enabledOrNull === null ? null : Boolean(enabledOrNull);
}

/**
 * Respects GNOME Shell's global "enable-animations" setting (St.Settings).
 */
export function isMotionEnabled() {
    if (_animationsOverride !== null)
        return _animationsOverride;
    try {
        const stSettings = St.Settings.get();
        if (stSettings && typeof stSettings.enable_animations === 'boolean')
            return stSettings.enable_animations;
    } catch (_e) {}
    return true;
}

/**
 * Returns 0 when immediate or animations are disabled, otherwise the requested ms duration.
 */
export function effectiveDuration(durationMs, immediate = false) {
    if (immediate || !isMotionEnabled())
        return 0;
    return Math.max(0, Math.round(durationMs));
}

/**
 * Safely stops any active transitions and eases GPU-friendly actor properties from current state.
 * Never resets starting state so interrupted transitions continue smoothly from their current frame.
 */
export function easeActor(actor, props, options = {}) {
    if (!actor || actor.is_destroyed?.())
        return false;

    const {
        duration = SHOW_DURATION_MS,
        mode = SHOW_MODE,
        immediate = false,
        onComplete = null,
        onStopped = null,
    } = options;

    try {
        actor.remove_all_transitions?.();
    } catch (_e) {}

    const ms = effectiveDuration(duration, immediate);
    if (ms <= 0 || typeof actor.ease !== 'function') {
        for (const [k, v] of Object.entries(props || {})) {
            try {
                actor[k] = v;
            } catch (_e) {}
        }
        if (typeof onComplete === 'function')
            onComplete();
        if (typeof onStopped === 'function')
            onStopped(true);
        return false;
    }

    const easeParams = {
        ...props,
        duration: ms,
        mode,
    };
    if (typeof onComplete === 'function')
        easeParams.onComplete = onComplete;
    if (typeof onStopped === 'function')
        easeParams.onStopped = onStopped;

    actor.ease(easeParams);
    return true;
}

export function animateShow(actor, props, options = {}) {
    return easeActor(actor, props, {
        duration: SHOW_DURATION_MS,
        mode: SHOW_MODE,
        ...options,
    });
}

export function animateHide(actor, props, options = {}) {
    return easeActor(actor, props, {
        duration: HIDE_DURATION_MS,
        mode: HIDE_MODE,
        ...options,
    });
}

export function animateMorph(actor, props, options = {}) {
    return easeActor(actor, props, {
        duration: MORPH_DURATION_MS,
        mode: MORPH_MODE,
        ...options,
    });
}

/**
 * Animate an added icon actor growing into place with a slight bounce (260ms EASE_OUT_BACK).
 */
export function animateIconAdd(actor, immediate = false) {
    if (!actor || actor.is_destroyed?.())
        return;
    actor.set_pivot_point?.(0.5, 0.5);
    const ms = effectiveDuration(SHOW_DURATION_MS, immediate);
    if (ms <= 0) {
        actor.remove_all_transitions?.();
        actor.scale_x = 1.0;
        actor.scale_y = 1.0;
        actor.opacity = 255;
        return;
    }
    actor.remove_all_transitions?.();
    actor.scale_x = 0.62;
    actor.scale_y = 0.62;
    actor.opacity = 0;
    easeActor(actor, {
        scale_x: 1.0,
        scale_y: 1.0,
        opacity: 255,
    }, {
        duration: SHOW_DURATION_MS,
        mode: ADD_BOUNCE_MODE,
    });
}

/**
 * Animate a removed icon actor shrinking out (180ms EASE_IN_QUAD), then invoke onDone to destroy it.
 */
export function animateIconRemove(actor, onDone, immediate = false) {
    if (!actor || actor.is_destroyed?.()) {
        onDone?.();
        return;
    }
    actor.set_pivot_point?.(0.5, 0.5);
    actor.reactive = false;
    easeActor(actor, {
        scale_x: 0.35,
        scale_y: 0.35,
        opacity: 0,
    }, {
        duration: HIDE_DURATION_MS,
        mode: HIDE_MODE,
        immediate,
        onComplete: () => onDone?.(),
    });
}

/**
 * Animate a background surface layer smoothly from prevWidth to nextWidth using pure GPU scale_x (360ms).
 * Never mutates layout width per frame and never stretches sibling icon/text actors.
 */
export function animateSurfaceWidthMorph(bgLayer, prevWidth, nextWidth, { pivotX = 0.5, immediate = false } = {}) {
    if (!bgLayer || bgLayer.is_destroyed?.())
        return false;
    if (!Number.isFinite(prevWidth) || !Number.isFinite(nextWidth) || prevWidth <= 1 || nextWidth <= 1)
        return false;
    if (Math.abs(prevWidth - nextWidth) < 1.5)
        return false;

    const ratio = Math.max(0.2, Math.min(4.0, prevWidth / nextWidth));
    bgLayer.set_pivot_point?.(pivotX, 0.5);

    const ms = effectiveDuration(MORPH_DURATION_MS, immediate);
    if (ms <= 0) {
        bgLayer.remove_all_transitions?.();
        bgLayer.scale_x = 1.0;
        return false;
    }

    // Preserve any in-flight scale_x so interrupted width changes start from current rendered width
    const curScale = Number.isFinite(bgLayer.scale_x) && bgLayer.scale_x > 0.05 ? bgLayer.scale_x : 1.0;
    const startScale = Math.max(0.2, Math.min(4.0, ratio * curScale));
    bgLayer.remove_all_transitions?.();
    bgLayer.scale_x = startScale;
    return animateMorph(bgLayer, { scale_x: 1.0 });
}

/**
 * Pure keyed reconciliation helper: computes added, removed, and kept keys in order
 * so UI lists update by key instead of destroying all children.
 */
export function reconcileKeyedList(prevKeys, nextKeys) {
    const prevList = Array.isArray(prevKeys) ? prevKeys : [];
    const nextList = Array.isArray(nextKeys) ? nextKeys : [];
    const prevSet = new Set(prevList);
    const nextSet = new Set(nextList);

    const added = [];
    const kept = [];
    for (const k of nextList) {
        if (prevSet.has(k))
            kept.push(k);
        else
            added.push(k);
    }

    const removed = [];
    for (const k of prevList) {
        if (!nextSet.has(k))
            removed.push(k);
    }

    return {
        added,
        removed,
        kept,
        nextOrder: [...nextList],
    };
}

/**
 * Pure FLIP slide delta helper: computes initial translation_x offsets (oldX - newX)
 * for kept keys that moved horizontally so they glide smoothly to their new slots.
 */
export function computeFlipDeltas(oldPositions, newPositions) {
    const deltas = new Map();
    if (!oldPositions || !newPositions)
        return deltas;
    for (const [key, newX] of newPositions.entries()) {
        if (!oldPositions.has(key))
            continue;
        const oldX = oldPositions.get(key);
        if (!Number.isFinite(oldX) || !Number.isFinite(newX))
            continue;
        const dx = oldX - newX;
        if (Math.abs(dx) > 0.5)
            deltas.set(key, dx);
    }
    return deltas;
}
