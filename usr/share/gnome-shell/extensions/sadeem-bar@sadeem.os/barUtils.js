// barUtils.js - Pure geometry, effective position, padding, concentric radii, intellihide & interaction helpers

export function computeEffectivePosition(layoutMode, position) {
    if (layoutMode === 'dock')
        return 'bottom';
    return position === 'top' ? 'top' : 'bottom';
}

export function computeBarGeometrySpecs(iconSize, cornerPreset = 'pill') {
    const clampedIcon = Math.max(24, Math.min(56, Math.round(Number(iconSize) || 36)));
    const buttonSize = clampedIcon + 12;
    const barHeight = Math.max(44, clampedIcon + 18);
    const sysPillHeight = Math.max(32, barHeight - 10);
    const sysIconSize = Math.max(16, Math.min(20, Math.round(15 + (clampedIcon - 24) * 0.15)));
    const sysFontSize = Math.max(12.5, Math.min(14.5, Number((12.5 + (clampedIcon - 24) * 0.06).toFixed(1))));
    const utilIconSize = Math.round(clampedIcon * 0.62);
    const startIconSize = Math.round(clampedIcon * 0.72);
    const islandHPad = cornerPreset === 'pill' ? 12 : 8;

    return {
        iconSize: clampedIcon,
        buttonWidth: buttonSize,
        buttonHeight: buttonSize,
        buttonSize,
        barHeight,
        sysPillHeight,
        sysIconSize,
        sysFontSize,
        utilIconSize,
        startIconSize,
        islandHPad,
    };
}

export function computeCornerRadius(preset, customVal, layoutMode, barHeight = 54) {
    const h = Math.max(44, Math.round(Number(barHeight) || 54));
    if (preset === 'sharp')
        return 0;
    if (preset === 'gnome')
        return 16;
    if (preset === 'pill')
        return layoutMode === 'panel' ? 18 : Math.round(h / 2);
    if (preset === 'custom')
        return Math.max(0, Math.min(32, Math.round(Number(customVal) || 0)));
    return layoutMode === 'panel' ? 18 : Math.round(h / 2);
}

export function computeInnerButtonRadius(preset, customVal, layoutMode, floating, barHeight, buttonSize) {
    const h = Math.max(44, Math.round(Number(barHeight) || 54));
    const b = Math.max(32, Math.round(Number(buttonSize) || 48));
    const outerR = computeCornerRadius(preset, customVal, layoutMode, h);

    if (preset === 'sharp')
        return 6;
    if (preset === 'gnome')
        return 11;
    if (preset === 'pill')
        return Math.round(b * 0.36);
    if (preset === 'custom')
        return Math.max(6, Math.min(Math.round(b / 2), outerR - 4));
    return Math.round(b * 0.36);
}

export function computeEdgeMargin(floating, floatingMargin) {
    if (!floating)
        return 0;
    return Math.max(0, Math.min(24, Math.round(Number(floatingMargin) || 0)));
}

export function computeOuterPadding(layoutMode, position, floating, floatingMargin) {
    const effPos = computeEffectivePosition(layoutMode, position);
    const margin = computeEdgeMargin(floating, floatingMargin);
    // Add 4px breathing space on the window-facing edge when floating so shadows are not clipped
    const innerBreath = floating ? 4 : 0;
    return {
        top: effPos === 'top' ? margin : innerBreath,
        bottom: effPos === 'bottom' ? margin : innerBreath,
        left: layoutMode === 'panel' ? margin : 0,
        right: layoutMode === 'panel' ? margin : 0,
    };
}

export function computeEffectiveOpacity(baseOpacity, dynamicOpacity, isWindowNear) {
    const base = Math.max(0.25, Math.min(1.0, Number(baseOpacity) || 0.88));
    if (dynamicOpacity && isWindowNear)
        return Math.max(base, 0.96);
    return base;
}

export function doesRectOverlapBar(rect, barRect, margin = 0) {
    if (!rect || !barRect)
        return false;
    const m = Math.max(0, Number(margin) || 0);
    return (
        rect.x < (barRect.x + barRect.width + m) &&
        (rect.x + rect.width) > (barRect.x - m) &&
        rect.y < (barRect.y + barRect.height + m) &&
        (rect.y + rect.height) > (barRect.y - m)
    );
}

export function computePreviewCloneSize(winW, winH, maxW = 220, maxH = 132) {
    const mW = Math.max(40, Math.round(Number(maxW) || 220));
    const mH = Math.max(30, Math.round(Number(maxH) || 132));
    const w = Number(winW);
    const h = Number(winH);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0)
        return { width: mW, height: mH };
    const scale = Math.min(mW / w, mH / h, 1);
    return {
        width: Math.max(1, Math.round(w * scale)),
        height: Math.max(1, Math.round(h * scale)),
    };
}

export function resolveClickAction(clickAction, winCount, isAppFocused) {
    const count = Math.max(0, Math.round(Number(winCount) || 0));
    if (count <= 0)
        return 'launch';

    if (clickAction === 'previews')
        return (count === 1 && !isAppFocused) ? 'activate' : 'previews';

    if (clickAction === 'overview')
        return (isAppFocused || count > 1) ? 'overview' : 'activate';

    if (clickAction === 'cycle')
        return isAppFocused ? 'cycle' : 'activate';

    if (clickAction === 'minimize')
        return isAppFocused ? 'minimize' : 'activate';

    // Default 'cycle-or-minimize'
    if (!isAppFocused)
        return 'activate';
    return count === 1 ? 'minimize' : 'cycle';
}

export function resolveMiddleClickAction(middleAction, winCount) {
    const count = Math.max(0, Math.round(Number(winCount) || 0));
    if (middleAction === 'none')
        return 'none';
    if (middleAction === 'close')
        return count > 0 ? 'close' : 'none';
    return 'new-window';
}

export function computeSurfaceBorderCss(layoutMode, position, floating, radiusPx, borderColor, barHeight = 54) {
    const effPos = computeEffectivePosition(layoutMode, position);
    const maxRadius = Math.round(Math.max(44, Number(barHeight) || 54) / 2);
    const r = Math.max(0, Math.min(Math.round(Number(radiusPx) || 0), maxRadius));

    if (floating) {
        return `border-radius: ${r}px; border: 1px solid ${borderColor};`;
    }

    if (layoutMode === 'panel') {
        if (effPos === 'top') {
            return (
                `border-radius: 0px; ` +
                `border-top-width: 0px; border-right-width: 0px; border-left-width: 0px; ` +
                `border-bottom: 1px solid ${borderColor};`
            );
        }
        return (
            `border-radius: 0px; ` +
            `border-right-width: 0px; border-bottom-width: 0px; border-left-width: 0px; ` +
            `border-top: 1px solid ${borderColor};`
        );
    }

    // Flushed edge-attached islands / dock: flat against monitor edge, rounded inward
    if (effPos === 'top') {
        return (
            `border-radius: 0px 0px ${r}px ${r}px; ` +
            `border: 1px solid ${borderColor}; border-top-width: 0px;`
        );
    }
    return (
        `border-radius: ${r}px ${r}px 0px 0px; ` +
        `border: 1px solid ${borderColor}; border-bottom-width: 0px;`
    );
}

export function computeCornerPeekTranslationX({
    layoutMode = 'islands',
    isRtl = false,
    monWidth = 1920,
    rowWidth = 800,
    edgeGap = 8,
} = {}) {
    if (layoutMode === 'panel' || layoutMode === 'dock')
        return 0;
    const mW = Math.max(1, Math.round(Number(monWidth) || 0));
    const rW = Math.max(0, Math.min(mW, Math.round(Number(rowWidth) || 0)));
    const gap = Math.max(0, Math.round(Number(edgeGap) || 0));
    const shift = Math.max(0, Math.round((mW - rW) / 2 - gap));
    return isRtl ? -shift : shift;
}

export function computeIndicatorSpecs(style, windowCount, isFocused) {
    const count = Math.max(0, Math.min(4, Math.round(Number(windowCount) || 0)));
    if (count <= 0)
        return [];

    if (style === 'line')
        return [{ kind: 'line', focused: Boolean(isFocused) }];

    if (style === 'dot') {
        const dots = [];
        for (let i = 0; i < count; i++)
            dots.push({ kind: 'dot', focused: Boolean(isFocused) && i === 0 });
        return dots;
    }

    // Default 'dashes': wide dash for focused active app, short dashes for open windows up to 4
    const dashes = [];
    for (let i = 0; i < count; i++) {
        const wide = Boolean(isFocused) && i === 0;
        dashes.push({ kind: wide ? 'dash-wide' : 'dash-short', focused: Boolean(isFocused) });
    }
    return dashes;
}

export function computeAdaptiveAppsFit({
    monWidth = 1920,
    layoutMode = 'islands',
    floating = true,
    floatingMargin = 8,
    cornerPreset = 'pill',
    requestedIconSize = 36,
    minIconSize = 24,
    appCount = 0,
    systemWidth = 0,
    fixedAppsChromeWidth = 0,
    itemSpacing = 4,
} = {}) {
    const monW = Math.max(320, Math.round(Number(monWidth) || 1920));
    const reqIcon = Math.max(24, Math.min(56, Math.round(Number(requestedIconSize) || 36)));
    const minIcon = Math.max(20, Math.min(reqIcon, Math.round(Number(minIconSize) || 24)));
    const count = Math.max(0, Math.round(Number(appCount) || 0));
    const spacing = Math.max(0, Math.round(Number(itemSpacing) || 4));
    const edgeMargin = computeEdgeMargin(floating, floatingMargin);
    const maxRowWidth = Math.max(280, monW - Math.max(16, edgeMargin * 2));

    const sysW = layoutMode === 'dock' ? 0 : Math.max(0, Math.round(Number(systemWidth) || 0));
    const reservedSys = sysW > 0 ? (sysW + 12) : 0;
    const fixedW = Math.max(0, Math.round(Number(fixedAppsChromeWidth) || 0));
    const availAppsWidth = Math.max(0, maxRowWidth - reservedSys - fixedW);

    const rowWidthFor = (visCount, hasOverflow, iconSz) => {
        const btnW = iconSz + 12;
        const slots = visCount + (hasOverflow ? 1 : 0);
        const appsW = slots > 0 ? (slots * btnW + (slots - 1) * spacing) : 0;
        return fixedW + appsW + reservedSys;
    };

    if (count === 0) {
        return {
            effectiveIconSize: reqIcon,
            visibleCount: 0,
            overflowCount: 0,
            totalRowWidth: fixedW + reservedSys,
        };
    }

    const fullWidth = rowWidthFor(count, false, reqIcon);
    if (fullWidth <= maxRowWidth) {
        return {
            effectiveIconSize: reqIcon,
            visibleCount: count,
            overflowCount: 0,
            totalRowWidth: fullWidth,
        };
    }

    const maxBtnW = Math.floor((availAppsWidth + spacing) / count) - spacing;
    const fitIcon = maxBtnW - 12;
    if (fitIcon >= minIcon) {
        const effIcon = Math.max(minIcon, Math.min(reqIcon, fitIcon));
        return {
            effectiveIconSize: effIcon,
            visibleCount: count,
            overflowCount: 0,
            totalRowWidth: rowWidthFor(count, false, effIcon),
        };
    }

    // Even at minIcon, all apps do not fit: keep minIcon and reserve 1 slot for the overflow button
    const minBtnW = minIcon + 12;
    let visCount = Math.max(
        0,
        Math.min(count - 1, Math.floor((availAppsWidth - minBtnW) / (minBtnW + spacing))),
    );
    while (visCount > 0 && rowWidthFor(visCount, true, minIcon) > maxRowWidth)
        visCount -= 1;

    return {
        effectiveIconSize: minIcon,
        visibleCount: visCount,
        overflowCount: count - visCount,
        totalRowWidth: rowWidthFor(visCount, true, minIcon),
    };
}
