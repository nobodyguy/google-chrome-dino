// Turns the Progressor's continuous force stream into discrete "pull" events.
// A pull fires once when the force reaches the threshold. The next one can fire only after
// the force drops below RELEASE_RATIO * threshold, so holding a hang never repeats a jump
// and sensor noise around the threshold cannot trigger an accidental double jump.
export const RELEASE_RATIO = 0.8;

export class PullDetector {
    constructor() {
        this._pulling = false;
    }

    reset() {
        this._pulling = false;
    }

    // Returns true exactly when a new pull starts.
    update(weight, threshold) {
        if (this._pulling) {
            if (weight < threshold * RELEASE_RATIO) {
                this._pulling = false;
            }
            return false;
        }

        if (weight >= threshold) {
            this._pulling = true;
            return true;
        }

        return false;
    }
}
