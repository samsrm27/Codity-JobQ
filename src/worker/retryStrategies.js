/**
 * Retry Strategies for Codity JobQ
 * Provides fixed, linear, and exponential backoff with jitter.
 */

/**
 * Fixed delay — always returns the same initialDelay regardless of attempt.
 * @param {number} attemptNumber - Current attempt (1-based)
 * @param {number} initialDelay - Delay in ms
 * @returns {number} delay in ms
 */
function fixed(attemptNumber, initialDelay) {
  return initialDelay;
}

/**
 * Linear delay — delay grows linearly with each attempt.
 * @param {number} attemptNumber - Current attempt (1-based)
 * @param {number} initialDelay - Base delay in ms
 * @param {number} multiplier - Unused for linear (kept for API symmetry)
 * @returns {number} delay in ms
 */
function linear(attemptNumber, initialDelay, multiplier) {
  return initialDelay * attemptNumber;
}

/**
 * Exponential delay — delay grows exponentially, capped at maxDelay.
 * Formula: min(initialDelay * multiplier^(attempt-1), maxDelay)
 * @param {number} attemptNumber - Current attempt (1-based)
 * @param {number} initialDelay - Base delay in ms
 * @param {number} multiplier - Growth factor per attempt
 * @param {number} maxDelay - Ceiling for the delay in ms
 * @returns {number} delay in ms
 */
function exponential(attemptNumber, initialDelay, multiplier, maxDelay) {
  const delay = initialDelay * Math.pow(multiplier, attemptNumber - 1);
  return Math.min(delay, maxDelay);
}

/**
 * Add random jitter (0-25% of the base delay) to prevent thundering herd.
 * @param {number} delay - Base delay in ms
 * @returns {number} delay with jitter applied
 */
function addJitter(delay) {
  const jitter = Math.random() * 0.25 * delay;
  return Math.round(delay + jitter);
}

/**
 * Dispatch to the right retry calculator based on strategy name.
 * @param {string} strategy - 'fixed' | 'linear' | 'exponential'
 * @param {number} attempt - Current attempt number (1-based)
 * @param {object} policy - Retry policy from DB
 * @param {number} policy.initial_delay_ms
 * @param {number} policy.multiplier
 * @param {number} policy.max_delay_ms
 * @returns {number} delay in ms (with jitter)
 */
function getRetryDelay(strategy, attempt, policy) {
  const { initial_delay_ms, multiplier, max_delay_ms } = policy;
  let delay;

  switch (strategy) {
    case 'fixed':
      delay = fixed(attempt, initial_delay_ms);
      break;
    case 'linear':
      delay = linear(attempt, initial_delay_ms, multiplier);
      break;
    case 'exponential':
      delay = exponential(attempt, initial_delay_ms, multiplier, max_delay_ms);
      break;
    default:
      console.warn(`[RetryStrategy] Unknown strategy "${strategy}", falling back to fixed`);
      delay = fixed(attempt, initial_delay_ms);
  }

  return addJitter(delay);
}

module.exports = { fixed, linear, exponential, addJitter, getRetryDelay };
