# Game Theoretic Incentives, Security and Trust Assumptions (Raw Thoughts)

## Win-win for All Parties

* It's a positive sum game for players unlike prediction markets. Entertainment value they get from the platform without paying anything vastly outweighs their time investment. A daily shot at rewards along with monthly jackpots creates organic viral loops and sticky retention. There might be some educational values too. In addition, frictionless onboarding of normal users also benefits solana and crypto ecosystem in general. (EDIT: now that i have used the product myself, it genuinely feels like a low risk way to test your ideas, leaderboard gamifies the experience)

* Prizes are lagging indicators of last months protocol performance. Say first few months we pay out from our own limited treasury. Say adoption surges suddenly one month. Then the next month, it is likely to perform even better because we lock the much of the profits made that month into our prize vault, and advertizes it via nextMonthsPrizeAllocation field or sth like that. Seing the eye watering prizes, more players swarm in. The more players we have, the more swap volumes we get and therefore more protocol revenue. Then the economy becomes self sustaining. It's a positive feedback loop that feeds onto itself. The expectation is that it becomes an example of how onchain gaming is supposed work. 

## Security

Economic attacks are negative sum game for the attacker.

* **Sybil Resistance:** Brute-forcing the winning lineup is not economically feasible. That's because the minimum number of possible picks is 82 billion assuming we have 6 slots for coins to be picked and 200 choices. Now to extract a daily win, hackers have to spin up 82B wallets and pay 1M in gas fees alone. If they try to brute force an entire 30 days season they get $82B^{30}$ = $82^{327}$ possible combinations -- ***many orders of magnitude harder than cracking the keys of all the bitcoin wallets that will ever exist***.

***note: although that sounds good in theory, in practice users I realized cluster towards similar coin pickups like majors or what's trending so might be easier than thought to win by bruter force, need to enforce other measures later like captcha, and phone verification when prize pool increases***

* **Market manipulation Attack:** A token is only selectable if it clears a **liquidity threshold that scales with prize**. For example today's daily prize is say $1000. Liquidity threshold is calculated as 100 times prize, which is $100k. By not allowing illiquid and easily manipulable coins we prevent this type of attack. Another protective mechanism is only allowing minimum five picks and equal allocation of seed dollars into each, meaning no custom allocation percentages, no same wrapped versions of the same coins, no stableconis. So even if the attackers somehow manipulates one token to win the prize, the impact on outcome will be 5x reduced. 

* **Mass Copy Attack:** An attacker can basically see all the player lineups and create a new account to lock each of these copied lineups. This guarantees that they score the highest point and tie at the top place. Our protection against that is that the person who claimed that lineup the first time is the one that wins.

## Trust Assumptions

* On resolution of the results, the backend operator (redundant cron job, manual trigger for demo) posts merkele root of the final table to solana smart contract. It also makes the final leaderboard table publicly accessible. Also all the entries for that period are stored as hashchain in solana in the order of arrival. Using these three pieces and coingecko hourly price archive, anyone can verify the correctness of the results.
* Smart contract treasury is only accessible to a nobody. The prize money is initially provided by discretionary deposit by trustee. once there is a fund the contract, smart contract allocates it for the prizes deterministically, and decays over month if no topups arrive. The major source of revenue is referral swap revenue when users click mirror trade and swap in in real life to follow themselves or top traders, as well as sponsorship. the prize amount and topup frequency is entirely discretionary. But trustee has an incentive to regularly top off for long term success and revenue.
* When smart contract receives the winner, it uses it's own immutable prize amount advertized at the start of the period to pay the winner, never trusting operator provided prize value. Once the trustee locks in the reward amount, it's final.
* Smart contract PDAs are cleared after an generous attestation period. Please note that it's not a challenge window. If somebody proves that the merkel root wasn't constructed fairly by the backend operator, the cost is broken trust instead of a clawback.
* Most important pieces of data in terms of trust and fairness are stored on chain, while trivial or infeasible data are stored in web2 servers. Real-time leaderboard for example is not possible to put on chain.
* If multiple users finish tied at first position, the payment is splitted equally.
* On resolution