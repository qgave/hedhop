export const performanceBudgets = {
    maxBundleSize: 500,
}

export function checkPerformanceBudgets(
    bundleSize: number,
    budgets = performanceBudgets
): { passed: boolean; warnings: string[] } {
    const warnings: string[] = []

    if (bundleSize > budgets.maxBundleSize * 1024) {
        warnings.push(
            `Bundle size (${(bundleSize / 1024).toFixed(0)}KB) exceeds budget (${budgets.maxBundleSize}KB)`
        )
    }

    return {
        passed: warnings.length === 0,
        warnings,
    }
}
