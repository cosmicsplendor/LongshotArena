# Game Theoretic Incentives, Security and Trust Assumptions (Raw Thoughts)

## Win-win for All Parties

* It's a positive sum game for players unlike prediction markets. Entertainment value they get from the platform without paying anything vastly outweighs their time investment. A daily shot at rewards along with monthly jackpots creates organic viral loops and sticky retention. There might be some educational values too. In addition, frictionless onboarding of normal users also benefits solana and crypto ecosystem in general.

* Prizes are lagging indicators of last months protocol performance. Say first few months we pay out from our own limited treasury, but adoption surges suddenly one month. Then the next month, it is likely to perform even better because protocol provably locks most of that profit into prizes for next month, and advertizes it via nextMonthsPrizeAllocation field or sth like that. Seing the eye watering prizes, more players swarm in. The more players we have, the more swap volumes we get and therefore more protocol revenue. Then the economy becomes self sustaining. It's a positive feedback loop that feeds onto itself. The expectation is that it becomes an example of how onchain gaming is supposed work.  

## Security

Economic attacks are negative sum game for the attacker.

* **Sybil Resistance:** Brute-forcing the winning lineup is not economically feasible. That's because the minimum number of possible picks is 2.5 billion assuming we have minimum 5 slots for coins to be picked and 200 choices. Now to extract a daily win, hackers have to spin up 2.5B wallets and pay 1M in gas fees alone. If they try to brute force an entire 30 days season you get $2.5B^{30}$ = $10^{281}$ possible combinations -- ***many orders of magnitude harder than cracking the keys of virtually all the bitcoin wallets that will ever exist***.

* **Market manipulation Attack:** A token is only selectable if it clears a **liquidity threshold that scales with prize**. For example today's daily prize is say $1000. Liquidity threshold is calculated as 100 times prize, which is $100k. By now allowing illiquid and easily manipulable coins we prevent this type of attack. Another protective mechanism is only allowing minimum five picks and equal allocation of seed dollars into each, meaning no custom allocation percentages, no same wrapped versions of the same coins, no stableconis. So even if the attackers somehow manipulates one token to win the prize, the impact on outcome will be 5x reduced. 
