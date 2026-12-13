The project is called index league and overall, it lets anyone pick a daily lineup of 6 crypto assets. Each user is handed fixed nominal virtual dollar amount, the exact amount doesn't matter the ratio and distribution does. The virtual dollar is just a number and doesn't need to be stored in blockchain, it might just as equally be 100 as 1k. The thing to optimize for, from users perspective, is the final value of their asset. The price of the asset at the moment of entry/lock is recorded off chain which can be verified agains coingecko's archives, so on equal allocation basis whatever number of particular token user gets is based on price at the time, final price is calculated from final table at the time of resolution. The blockchain doesn't know or care about these price parameters, it trusts the operator submitting final resolution to be truthful, and accepts merkel root as untamperable proof of the locked in result. 

so the program is supposed to be the trust and settlement layer. It should do these things:
1. Be the source of truth for the rules of the game.

    There are two roles: admin and operator. admin can set: admin, operator, payout token mint, monthly prize amount, daily prize amount. Operator can update operator. 
    
    Fields (kept in a config PDA, prizes held in a vault token account owned by a program PDA):
    timestamp: genesis timestamp, passed during initialization or auto computed from the Clock sysvar if not passed and immutable
    dailyPrize: prize amount in prize token units, initially zero
    seasonPrize: monthly prize in token unites, initially zero
    pendingPrize: mutable field tracking unpaid prizes, subtracted upon payment, initially zero
    daysResolved[dayId] / monthResolved[season]: bool, false by default, only set true by the matching resolve instruction. todaysPrize and monthsPrize only compute if daysResolved[currentDayId - 1] and monthResolved[currentSeason - 1] are true (day 0 and season 1 skip the check), otherwise the program rejects and the backend shows something like "table is being resolved, wait".
    lastResolvedDay / lastResolvedSeason: counters in the config PDA, initially zero (or the first dayId minus one, depending on whether dayId starts at 0). only the matching resolve instruction increments them, and only by exactly one, so resolution is sequential and a day can't be skipped. todaysPrize and monthsPrize only compute if lastResolvedDay >= currentDayId - 1 and lastResolvedSeason >= currentSeason - 1, otherwise the program rejects and the backend shows something like "table is being resolved, wait".

    Derived fields (no getters on solana so these are computed in the instructions and client side from account state):
    genesis: start timestamp in seconds
    todaysPrize: minimum(dailyPrize, vault balance - pending prize)
    monthsPrize: minimum(seasonPrize, vault balance - daysRemainingInMonthIncludingToday * dailyPrize - pending prize)
    currentDayId: floor((Clock unix_timestamp - genesis) / 1day)
    currentDayOfMonth: currentDayId % 30 + 1
    currentSeason: floor(currentDayId / 30) + 1

    Dynamic PDAs, one per season and one per day, seeded by the id (close them after 30 days to reclaim rent or should i keep it permanent):
    winners: {
        monthly: {
            [season]: WinnerData{ pubkey, amount, prizeDistributed }
        },
        daily: {
            [dayId]: WinnerData{pubkey, amount, prizeDistributed}
        }
    }
    merkelRoots: {
        monthly: {
            [season]: root
        },
        daily: {
            [dayId]: root
        }
    }

    Error codes:
    DayNotPassed
    AlreadyResolved
   
2. merkle root submitted during daily and monthly resolution by the trusted operator along with winner pubkey and respectively dayId and monthId. Enforce that it's not possible to resolve the dayId/month if that day or month hasn't passed, probably warrants separate calls. merkel is just kept in pda for later reference or attestation with expiring timelock. I think winner pubkey is enough for prize distribution since the token account is derived from it. also stores pda per season and per day for the winner and root. There can only be only one winner per season (monthly) and per day, which the PDA seeds enforce since init fails if it already exists. the winner is paid in the same instruction that stores merkle root of resolution if it succeeds (winner's USDC ATA is created by  in the resolve instruction if it doesn't exist) or otherwise there should be a pay pending instruction that can be permissionlessly called. claimed flag is there for idempotency to prevent multiple payouts. two separate instructions one for monthly resolution another for daily.

resolution can only be called for a dayId or season that has fully passed (checked against the Clock sysvar), and it flips daysResolved[dayId] or monthResolved[season] to true on success, so resolving the same id twice fails.

if nobody played or no one qualifies for that day or season, the operator still has to resolve it with a null winner (default pubkey, no merkle root needed or zero root), no payout happens, the daily prize just stays in the vault and rolls over, and the resolved flag is still set so the system doesn't get stuck.

3. Implied (not important for implementation): balance on the usdc token is topped of by discretionarily by the admin. the funds can initially come from admin's own pockets initially but as the users grow they find more monetization opportunities like jupiter dex referral, ad and sponsorship. 

That should be it i think for now.