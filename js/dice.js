/**
 * Dice roller using crypto.getRandomValues() with rejection sampling
 * to eliminate modulo bias. Each face has exactly 1/6 probability.
 */

class Dice {
    /**
     * Roll a single die (1-6) using crypto-secure randomness.
     */
    rollDie() {
        const maxUnbiased = 252; // Largest multiple of 6 below 256
        let value;
        do {
            const arr = new Uint8Array(1);
            crypto.getRandomValues(arr);
            value = arr[0];
        } while (value >= maxUnbiased);
        return (value % 6) + 1;
    }

    /**
     * Roll both dice.
     * Returns { die1, die2, isDouble, moves } where moves is the list
     * of die values to play (4 entries for doubles, 2 otherwise).
     */
    roll() {
        const die1 = this.rollDie();
        const die2 = this.rollDie();
        const isDouble = die1 === die2;
        return {
            die1,
            die2,
            isDouble,
            moves: isDouble ? [die1, die1, die1, die1] : [die1, die2]
        };
    }
}

// Export for Node.js tests
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Dice;
}
