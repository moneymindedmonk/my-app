import { useState, useEffect, useCallback } from "react";

// ─── CONSTANTS ───────────────────────────────────────────────────────────────

const CORRECT_PASSWORD = "#Whatif?";

const BASE_PROMPT = `Generate efficient Python code (using pandas and numpy) that performs the following tasks:
Input Handling
{{CSV_PROFILE}}
Validate required columns (Date, Time, open, high, Low, Close).
Preserve all original data without modification.
Respect system resource limits (RAM 12.7 GB, Disk 107 GB).

Strategy Specifications:-
Trade direction:- {{TRADE_DIRECTION}}
Entry condition logic here:- {{ENTRY_CONDITIONS}}
Exit condition logic here:- {{EXIT_CONDITIONS}}

ADDITIONS (APPENDED — DO NOT MODIFY ABOVE CONTENT)

TRADE ENGINE STATE MANAGEMENT (MANDATORY)
• Don't Ignore new BUY signals while a trade is active.
• A new trade can begin even if the previous trade is active.
• Trades must be processed in strict chronological order.
• Trade_ID must increment sequentially (1, 2, 3, …).

DATA PRESERVATION REQUIREMENT
The original dataset must remain unchanged in structure, order, and values.
• Do NOT modify, delete, reorder, or overwrite any existing columns.
• Do NOT aggregate or resample the data.
• Do NOT alter OHLC, indicators, or timestamps.
Instead, append new columns to the dataset to mark trade activity and computed metrics.
Each row must remain aligned with the original data.
Trade signals should be marked on the rows where they occur, without altering any existing values.

TRADE ROW CONSOLIDATION RULE (MANDATORY)
All trade lifecycle data must be written onto a single row — the entry row.
This is the row where Trade_ID is assigned. Every column belonging to a trade must be populated on that same row, regardless of which bar in the dataset the event physically occurred on.
The following columns must ALL appear on the entry row:
Trade_ID, Entry_Price, Entry_Time, Entry_Date, Entry_Day_Name, Peak_Price, Peak_Points, Exit_Price, Exit_Time, Exit_Date, Exit_Reason, Time_To_Peak, Real_Achieved_Points, Velocity_To_Peak, Velocity_To_Exit, MAE, Drawdown_Till_Exit, Market_State, Entry_Day_Name, Time_Session

The exit values must be looked up and back-filled onto the entry row.

FORBIDDEN PATTERNS
❌ Writing Exit_Price, Exit_Date, or Exit_Time onto any row other than the entry row of that trade.
❌ Splitting trade data across multiple rows.
❌ Leaving exit columns blank on the entry row because the exit event occurs later in the dataset.

IMPLEMENTATION INSTRUCTION FOR THE CODE
df.at[entry_idx, 'Exit_Price']  = exit_price
df.at[entry_idx, 'Exit_Date']   = exit_date
df.at[entry_idx, 'Exit_Time']   = exit_time
df.at[entry_idx, 'Exit_Reason'] = exit_reason

OVERLAPPING TRADES RULE
When a new trade begins before a previous trade has exited, the same rule applies without exception. Each trade's exit data must live on its own entry row, completely independent of other trades.

FINAL TRADE OUTPUT — 30 ARGUMENTS EXPECTED IN OUTPUT FILE.

Indicators: RSI(14), ADX(14), ATR(14), CPR (previous period), VWAP, TWAP.

Trade Lifecycle Columns (in order):
Trade_ID, Entry_Price, Entry_Time, Entry_Date, Entry_Day_Name, Peak_Price, Peak_Points, Exit_Price, Exit_Time, Exit_Date, Exit_Reason, Time_To_Peak, Real_Achieved_Points, Velocity_To_Peak, Velocity_To_Exit, MAE, Drawdown_Till_Exit, Market_State, Time_Session.

Candle Analytics: Body_Range, Range, Body_Ratio, Candle_Color, Candle_Type.

Formatting Rules:
Indicators rounded to 2 decimals. Prices: 2 decimal places. Metrics: 2 decimal places.
Freeze header rows. Preserve Date/Time format. Respect system limits (RAM 12.7GB).

ERROR HANDLING: Handle missing columns, zero range candles, division by zero, invalid syntax, unexpected values.

PYTHON VERSION COMPATIBILITY (MANDATORY):
Do NOT use subscripted generic return type hints such as tuple[pd.Series, pd.Series, pd.Series] in function signatures. This syntax is only valid in Python 3.9+ and will raise a TypeError on older runtimes (including some Colab environments).
Use the unsubscripted form instead:
  WRONG:  def compute_cpr(df: pd.DataFrame) -> tuple[pd.Series, pd.Series, pd.Series]:
  CORRECT: def compute_cpr(df: pd.DataFrame) -> tuple:
This applies to all functions that return tuple, list, dict, or other generic types.

END-OF-DATA EXIT — STALE VARIABLE BUG (MANDATORY):
When force-closing trades that are still active at the end of the dataset, always read Exit_Date and Exit_Time directly from the DataFrame using df.at[last_i, "Date"] and df.at[last_i, "Time"]. Never reuse local variables from the main loop (exit_date, exit_time) as they may hold values from the last trade that was closed mid-loop, not from the final row.
  WRONG:  df.at[eidx, "Exit_Date"] = str(exit_date)[:10]
  CORRECT: df.at[eidx, "Exit_Date"] = str(df.at[last_i, "Date"])[:10]
  CORRECT: df.at[eidx, "Exit_Time"] = str(df.at[last_i, "Time"])

JUPYTER / GOOGLE COLAB COMPATIBILITY (MANDATORY):
Never use sys.argv[1] directly. In Colab and Jupyter, sys.argv contains kernel config flags (e.g. '-f', '/root/.local/share/jupyter/runtime/kernel-xxxx.json') which are NOT user-supplied CSV paths. Using sys.argv[1] directly will cause a ValueError: Missing required columns because the kernel JSON file gets loaded instead of the CSV.

Use EXACTLY this pattern at the bottom of the script:

INPUT_FILE = "your_data.csv"   # ← default fallback

if __name__ == "__main__":
    import sys
    # Filter out Jupyter/Colab kernel flags like '-f' and its argument
    user_args = [a for a in sys.argv[1:] if not a.startswith('-') and not a.endswith('.json')]
    path = user_args[0] if user_args else INPUT_FILE
    result_df = main(input_file=path)

This ensures:
• Local execution: picks up the CSV path from the command line if provided.
• Google Colab / Jupyter: falls back to INPUT_FILE safely, ignoring kernel flags.
• No manual adjustment needed when switching environments.

Output File: "trades_augmented.xlsx" — Single sheet, original data first, all computed columns appended to the right.`;

// ─── DATA ────────────────────────────────────────────────────────────────────

const ALL_ENTRY = [
  { id:"ec01", label:"EC1 — Next Day Open Entry", category:"Basic Entry", requires:"Date, Open, Fast_SMA, Slow_SMA, BUY_signal", text:"THEORETICAL DEFINITION: The Next Day Open Entry is the baseline execution method used after a bullish SMA crossover signal. Because a crossover is only confirmed after the signal day closes, the earliest realistic execution occurs at the next trading day's open. This rule eliminates lookahead bias and reflects how real traders act on daily data.\n\nWHAT IT DOES: Detects a confirmed bullish SMA crossover (BUY_signal transitions from 0 to 1). Waits for the next trading session. Executes entry at the next day's open price.\n\nWHY IT EXISTS: Ensures realistic execution without lookahead bias. Provides the baseline entry benchmark for comparing all other entry rules.\n\nLOGICAL RULE: Let T = crossover day where BUY_signal(T)=1 AND BUY_signal(T-1)=0. Entry triggers at Open(T+1).\n\nEXAMPLE: Crossover confirmed on 11 Jan. Next day 12 Jan open = 106. Entry Date: 12 Jan, Entry Price: 106." },
  { id:"ec02", label:"EC2 — Next Day Open + Gap-Up Confirmation", category:"Basic Entry", requires:"Date, Open, Close, Fast_SMA, Slow_SMA, BUY_signal", text:"THEORETICAL DEFINITION: An enhanced version of the baseline next-day open entry. After a confirmed bullish SMA crossover, this rule additionally requires the next day to open above the crossover day's closing price — forming a gap-up open. A gap-up indicates strong overnight demand.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND BUY_signal(T-1)=0 AND Open(T+1) > Close(T) THEN Entry at Open(T+1).\n\nEXAMPLE: Crossover on 11 Jan. Close(11 Jan)=105. Open(12 Jan)=108. Since 108>105 → gap-up confirmed. Entry Date: 12 Jan, Entry Price: 108." },
  { id:"ec03", label:"EC3 — High Break Entry", category:"Basic Entry", requires:"Date, High, BUY_signal", text:"THEORETICAL DEFINITION: The High Break Entry confirms momentum after a bullish SMA crossover by requiring the next trading day to break above the crossover day's high. This is a breakout confirmation — it proves buyers are actively pushing to new intraday highs.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND BUY_signal(T-1)=0 AND High(T+1) > High(T) THEN Entry at High(T+1).\n\nEXAMPLE: Crossover 11 Jan. High(11 Jan)=108. High(12 Jan)=110. Since 110>108 → breakout confirmed. Entry Date: 12 Jan, Entry Price: 110." },
  { id:"ec04", label:"EC4 — Retest Entry (Fast SMA Support)", category:"Basic Entry", requires:"Low, High, Fast_SMA, BUY_signal", text:"THEORETICAL DEFINITION: The Retest Entry waits for price to pull back to the fast SMA after a bullish crossover, then enters when price resumes moving upward. Avoids buying overextended moves and seeks a confirmed re-entry at dynamic support.\n\nLOGICAL RULE: After BUY_signal(T)=1, find day P where Low(P) <= Fast_SMA(P). Then find day B where High(B) > High(P). Entry at High(B).\n\nEXAMPLE: Crossover 11 Jan. Pullback on 12 Jan. Breakout on 13 Jan. Entry Date: 13 Jan, Entry Price: 110." },
  { id:"ec05", label:"EC5 — Delayed Entry (2-Day Confirmation)", category:"Basic Entry", requires:"Close, Fast_SMA, Slow_SMA, BUY_signal", text:"THEORETICAL DEFINITION: The Delayed Entry waits two full trading days after a bullish crossover before entering, then confirms price is still above both SMAs in proper bullish alignment. Filters short-lived whipsaw crossovers.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Close(T+2) > Fast_SMA(T+2) > Slow_SMA(T+2) THEN Entry at Close(T+2).\n\nEXAMPLE: Crossover 11 Jan. On 13 Jan (T+2): Close=109, Fast_SMA=107, Slow_SMA=104 → alignment confirmed. Entry Date: 13 Jan, Entry Price: 109." },
  { id:"ec06", label:"EC6 — SMA Separation >= 1%", category:"SMA Filter", requires:"Fast_SMA, Slow_SMA, BUY_signal", text:"THEORETICAL DEFINITION: Requires the fast SMA to be at least 1% above the slow SMA at crossover. Filters marginal or noise-driven crossovers and confirms meaningful trend expansion.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND (Fast_SMA(T) - Slow_SMA(T)) / Slow_SMA(T) * 100 >= 1 THEN Entry at Open(T+1).\n\nEXAMPLE: Fast_SMA=105, Slow_SMA=103. Separation = 1.94% >= 1% → entry confirmed." },
  { id:"ec07", label:"EC7 — SMA Separation >= 2%", category:"SMA Filter", requires:"Fast_SMA, Slow_SMA, BUY_signal", text:"THEORETICAL DEFINITION: Identical to EC6 but requires a stricter 2% minimum SMA separation. Confirms a mature, strongly expanding trend with meaningful distance between the two SMAs.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND (Fast_SMA(T) - Slow_SMA(T)) / Slow_SMA(T) * 100 >= 2 THEN Entry at Open(T+1).\n\nEXAMPLE: Fast_SMA=108, Slow_SMA=105. Separation = 2.86% >= 2% → entry confirmed." },
  { id:"ec08", label:"EC8 — Rising SMA Filter", category:"SMA Filter", requires:"Fast_SMA, Slow_SMA, BUY_signal", text:"THEORETICAL DEFINITION: Requires both SMAs to be rising on the crossover day. A crossover where both SMAs are rising confirms strengthening directional momentum, not just a temporary intersection.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Fast_SMA(T) > Fast_SMA(T-1) AND Slow_SMA(T) > Slow_SMA(T-1) THEN Entry at Open(T+1).\n\nEXAMPLE: Fast_SMA: 103→106 (rising). Slow_SMA: 100→102 (rising). Both rising confirmed → entry." },
  { id:"ec09", label:"EC9 — Price Above SMA_50", category:"SMA Filter", requires:"Close, SMA_50, BUY_signal", text:"THEORETICAL DEFINITION: Adds a medium-term trend filter by requiring price to be above the 50-day SMA at the time of the bullish crossover. Filters counter-trend bounces within ongoing downtrends.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Close(T) > SMA_50(T) THEN Entry at Open(T+1).\n\nEXAMPLE: Close(T)=110, SMA_50(T)=105. 110 > 105 → medium-term bullish alignment confirmed." },
  { id:"ec10", label:"EC10 — Price Above SMA_200", category:"SMA Filter", requires:"Close, SMA_200, BUY_signal", text:"THEORETICAL DEFINITION: Applies the strictest trend-direction filter by requiring price to be above the 200-day SMA at crossover. The 200-day SMA is the most widely watched long-term trend indicator.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Close(T) > SMA_200(T) THEN Entry at Open(T+1).\n\nEXAMPLE: Close(T)=115, SMA_200(T)=98. Well above long-term trend → confirmed. Entry at Open(T+1)." },
  { id:"ec11", label:"EC11 — Bullish Crossover Candle Filter", category:"Candle Filter", requires:"Open, Close, BUY_signal", text:"THEORETICAL DEFINITION: Requires the crossover day itself to close above its open — forming a bullish (green) candle. A bullish candle on the crossover day means buyers dominated the intraday session.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Close(T) > Open(T) THEN Entry at Open(T+1).\n\nEXAMPLE: Open(T)=102, Close(T)=107. Bullish candle confirmed → entry at Open(T+1)." },
  { id:"ec12", label:"EC12 — Strong Momentum Candle (Range Expansion)", category:"Candle Filter", requires:"High, Low, BUY_signal", text:"THEORETICAL DEFINITION: Requires the crossover day to have a wider price range than the prior day, indicating expanding volatility and increasing market energy at the crossover point.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND (High(T)-Low(T)) > (High(T-1)-Low(T-1)) THEN Entry at Open(T+1).\n\nEXAMPLE: Range(T-1)=4pts, Range(T)=7pts → range expanded. Entry at Open(T+1)." },
  { id:"ec13", label:"EC13 — Gap-Up Open + Volume Expansion", category:"Candle Filter", requires:"Open, Close, Volume, BUY_signal", text:"THEORETICAL DEFINITION: After the crossover on T, requires the next day (T+1) to gap-up above T's close AND have higher volume than T. Confirms both overnight demand and participation expansion.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Open(T+1)>Close(T) AND Volume(T+1)>Volume(T) THEN Entry at Open(T+1).\n\nEXAMPLE: Close(T)=105, Open(T+1)=109 (gap-up). Volume expanded. Entry at 109." },
  { id:"ec14", label:"EC14 — High Break + Volume Confirmation", category:"Volume + Price", requires:"High, Volume, BUY_signal", text:"THEORETICAL DEFINITION: This rule requires a breakout above the crossover day's high AND increased volume on the breakout day. This is the most direct momentum-and-participation confirmation: price must take out the prior high (structure break) and do so with more volume than the signal day (participation confirmation).\n\nWHAT IT DOES: Checks High(T+1) > High(T) (breakout) AND Volume(T+1) > Volume(T) (volume expansion). Both must be true. Entry at High(T+1).\n\nWHY IT EXISTS: A high break without volume can be a fake breakout. Volume expansion confirms real buyers are driving the breakout, not just intraday noise or thin market conditions.\n\nWHAT IT CONFIRMS: Structural breakout above the crossover high. Active buyer participation driving the breakout. High probability of sustained momentum continuation.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND High(T+1)>High(T) AND Volume(T+1)>Volume(T) THEN Entry at High(T+1).\n\nEXECUTION STEPS: (1) Detect crossover. (2) Check High(T+1) > High(T). (3) Check Volume(T+1) > Volume(T). (4) Both confirmed → entry at High(T+1). (5) Either failed → no entry.\n\nMISSING DATA HANDLING: If High or Volume for T or T+1 missing — log error and skip.\n\nEXAMPLE: High(T)=108. High(T+1)=112 (breakout). Volume(T)=120k, Volume(T+1)=180k → confirmed. Entry at 112." },
  { id:"ec15", label:"EC15 — Retest Entry + Volume Confirmation", category:"Volume + Price", requires:"Low, Volume, BUY_signal", text:"THEORETICAL DEFINITION: This rule extends EC4 (Retest Entry) by adding a volume dimension. After the crossover, it waits for a pullback to support on DECLINING volume (weak selling), then enters on the advance on RISING volume (strong buying resumption). This volume-validated retest is considered one of the highest-quality entry patterns in trend trading.\n\nWHAT IT DOES: After crossover, identifies pullback day P where Low(P) <= Fast_SMA(P) AND Volume(P) < Volume(P-1). Then identifies advance day B where price breaks above High(P) AND Volume(B) > Volume(P). Entry at High(B).\n\nWHY IT EXISTS: Low-volume pullbacks mean sellers are not committed. High-volume resumption means buyers are returning with conviction. Together they confirm a textbook healthy retest scenario.\n\nLOGICAL RULE: Find P where Low(P)<=Fast_SMA(P) AND Vol(P)<Vol(P-1). Find B where High(B)>High(P) AND Vol(B)>Vol(P). Entry at High(B).\n\nEXAMPLE: Pullback on 12 Jan (low volume, touched SMA). Advance on 13 Jan (high volume breakout). Entry Date: 13 Jan, Entry Price: 110." },
  { id:"ec16", label:"EC16 — Volume Expansion Breakout", category:"Volume", requires:"Volume, BUY_signal", text:"THEORETICAL DEFINITION: This is the simplest volume-based filter: the crossover day must show higher volume than the previous day. Volume expansion on the signal day confirms that the crossover is backed by increasing market participation — not a quiet, low-conviction event.\n\nWHAT IT DOES: Checks Volume(T) > Volume(T-1). If true → enters at Open(T+1).\n\nWHY IT EXISTS: Crossovers on declining volume often fail. When volume expands on the crossover day, more participants are actively buying at the new signal level — a basic but important confirmation.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Volume(T) > Volume(T-1) THEN Entry at Open(T+1).\n\nEXAMPLE: Volume(T-1)=100k, Volume(T)=150k. Expansion of 50% → strong confirmation. Entry at Open(T+1)." },
  { id:"ec17", label:"EC17 — Volume Surge Confirmation", category:"Volume", requires:"Volume, BUY_signal", text:"THEORETICAL DEFINITION: This rule requires the crossover day's volume to exceed the highest volume of the preceding 5 trading days — a 5-day volume high. This identifies unusual, abnormal buying activity at the crossover, consistent with institutional accumulation or major news-driven demand.\n\nWHAT IT DOES: Computes MAX(Volume over last 5 days before T). Checks Volume(T) > that maximum. If true → entry at Open(T+1).\n\nWHY IT EXISTS: Exceeding the 5-day volume high is statistically uncommon. When it coincides with a bullish crossover, it signals an exceptionally high-conviction entry — institutional-grade buying that overwhelms recent participation levels.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Volume(T) > max(Volume[T-5:T-1]) THEN Entry at Open(T+1).\n\nEXAMPLE: Prior 5-day volumes: 100k, 90k, 110k, 95k, 105k. Max=110k. Crossover day volume=160k > 110k → surge confirmed. Entry at Open(T+1)." },
  { id:"ec18", label:"EC18 — Low Volume Pullback Entry", category:"Volume", requires:"Volume, BUY_signal", text:"THEORETICAL DEFINITION: After the crossover, this rule waits for a multi-day price pullback accompanied by declining volume, then enters on the first day volume rises again. Declining volume during a pullback is the key signature of a 'healthy' retracement — it tells you sellers are not committed and the path of least resistance remains upward.\n\nWHAT IT DOES: After crossover on T, monitors for consecutive days of declining volume (pullback phase). When volume rises again after declining → entry at that day's open or close.\n\nWHY IT EXISTS: Declining volume pullback = sellers are exhausted. Rising volume resumption = buyers are returning with conviction. Together they define an ideal re-entry point.\n\nLOGICAL RULE: After BUY_signal(T), find N consecutive days where Volume is declining. On first day D where Volume(D) > Volume(D-1) after the declining sequence → Entry at Open(D) or Open(D+1).\n\nEXAMPLE: Pullback days: Vol=120k→90k→70k (declining). Then Vol=110k (rising) → buyer return confirmed. Entry at Open of rising day." },
  { id:"ec19", label:"EC19 — Volume Dry-Up Before Breakout", category:"Volume", requires:"Volume, BUY_signal", text:"THEORETICAL DEFINITION: This rule looks for 2-3 consecutive days of declining volume BEFORE the breakout day — a pattern known as 'volume dry-up' or 'energy coiling.' When volume shrinks over multiple sessions before a breakout, it signals a compression of selling pressure and a buildup of latent buying energy about to be released.\n\nWHAT IT DOES: After crossover, identifies 2-3 consecutive days of declining volume (dry-up phase). Then when a breakout occurs on the next day with expanding volume → entry at breakout high.\n\nWHY IT EXISTS: Volume dry-up before breakout is one of the most reliable setups in technical analysis. It represents a market that has 'recharged' after the initial crossover move, ready to continue higher with renewed energy.\n\nLOGICAL RULE: Find 2-3 days where Volume(D) < Volume(D-1). Then find day B where Volume(B) > Volume(B-1) AND price breaks out above recent high → Entry at High(B).\n\nEXAMPLE: Volume: 150k→120k→90k (2-day dry-up). Next day: 160k with breakout. Energy release confirmed → entry at breakout high." },
  { id:"ec20", label:"EC20 — SMA Sep >= 1% + Volume > Prev Day", category:"SMA + Volume", requires:"Fast_SMA, Slow_SMA, Volume, BUY_signal", text:"THEORETICAL DEFINITION: Combines the EC6 separation filter with basic volume expansion. SMA separation >= 1% confirms meaningful trend momentum, while volume exceeding the prior day confirms participation acceleration.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Separation%>=1 AND Volume(T)>Volume(T-1) THEN Entry at Open(T+1)." },
  { id:"ec21", label:"EC21 — SMA Sep >= 1% + Volume > 5-Day Avg", category:"SMA + Volume", requires:"Fast_SMA, Slow_SMA, Volume, BUY_signal", text:"THEORETICAL DEFINITION: Extends EC20 by comparing volume to a 5-day average instead of the prior single day. The 5-day average provides a more stable baseline of recent participation.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Separation%>=1 AND Volume(T)>=mean(Volume[T-5:T-1]) THEN Entry at Open(T+1)." },
  { id:"ec22", label:"EC22 — SMA Sep >= 1% + Volume > 10-Day Avg", category:"SMA + Volume", requires:"Fast_SMA, Slow_SMA, Volume, BUY_signal", text:"THEORETICAL DEFINITION: Uses a 10-day volume average as the threshold for the volume filter combined with 1% SMA separation. The 10-day average captures a broader window of typical participation.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Separation%>=1 AND Volume(T)>=mean(Volume[T-10:T-1]) THEN Entry at Open(T+1)." },
  { id:"ec23", label:"EC23 — SMA Sep >= 2% + Volume > 5-Day Avg", category:"SMA + Volume", requires:"Fast_SMA, Slow_SMA, Volume, BUY_signal", text:"THEORETICAL DEFINITION: Combines the stricter 2% separation filter with a 5-day average volume comparison. Higher separation + broader volume window = fewer but higher-conviction entries.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Separation%>=2 AND Volume(T)>=mean(Volume[T-5:T-1]) THEN Entry at Open(T+1)." },
  { id:"ec24", label:"EC24 — SMA Sep >= 2% + Volume > 10-Day Avg", category:"SMA + Volume", requires:"Fast_SMA, Slow_SMA, Volume, BUY_signal", text:"THEORETICAL DEFINITION: The most selective SMA+Volume combination — 2% separation combined with a 10-day volume average. Very few crossovers qualify but those that do are backed by both structural strength and institutional-grade participation.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Separation%>=2 AND Volume(T)>=mean(Volume[T-10:T-1]) THEN Entry at Open(T+1)." },
  { id:"ec25", label:"EC25 — Rising SMAs + Volume Confirmation", category:"SMA + Volume", requires:"Fast_SMA, Slow_SMA, Volume, BUY_signal", text:"THEORETICAL DEFINITION: Combines the EC8 rising SMA filter with a volume expansion check. Both SMAs must be rising AND the crossover day's volume must exceed the prior day.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Fast_SMA(T)>Fast_SMA(T-1) AND Slow_SMA(T)>Slow_SMA(T-1) AND Volume(T)>Volume(T-1) THEN Entry at Open(T+1)." },
  { id:"ec26", label:"EC26 — Price Above SMA_200 + Volume Confirmation", category:"SMA + Volume", requires:"Close, SMA_200, Volume, BUY_signal", text:"THEORETICAL DEFINITION: Combines long-term trend alignment (price above SMA_200) with basic volume expansion. Ensures only crossovers in long-term bull market environments AND backed by rising participation.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Close(T)>SMA_200(T) AND Volume(T)>Volume(T-1) THEN Entry at Open(T+1)." },
  { id:"ec27", label:"EC27 — Bullish Crossover Candle + Volume", category:"Candle + Volume", requires:"Open, Close, Volume, BUY_signal", text:"THEORETICAL DEFINITION: Combines EC11 (bullish candle on crossover day) with volume expansion. The crossover day must close above its open AND volume must exceed the prior day.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Close(T)>Open(T) AND Volume(T)>Volume(T-1) THEN Entry at Open(T+1)." },
  { id:"ec28", label:"EC28 — Strong Momentum Candle + Volume", category:"Candle + Volume", requires:"High, Low, Volume, BUY_signal", text:"THEORETICAL DEFINITION: Combines EC12 (range expansion) with volume expansion. The crossover day must have a wider range than the prior day AND higher volume.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND (High(T)-Low(T))>(High(T-1)-Low(T-1)) AND Volume(T)>Volume(T-1) THEN Entry at Open(T+1)." },
  { id:"ec29", label:"EC29 — Gap-Up + Volume Above Average (Refined)", category:"Candle + Volume", requires:"Open, Close, Volume, BUY_signal", text:"THEORETICAL DEFINITION: A refined version of EC13. Requires T+1 volume to exceed the 20-day average volume — a stricter participation test than just beating yesterday.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND Open(T+1)>Close(T) AND Volume(T+1)>=mean(Volume[T-19:T]) THEN Entry at Open(T+1)." },
  { id:"ec30", label:"EC30 — Inside Bar Breakout", category:"Structure", requires:"High, Low, BUY_signal", text:"THEORETICAL DEFINITION: After a bullish crossover, waits for an inside bar — a day where the High and Low are both contained within the prior day's range. The subsequent breakout above the inside bar's high represents an energy release.\n\nLOGICAL RULE: Find I after T where High(I)<High(I-1) AND Low(I)>Low(I-1). Then find B where High(B)>High(I). Entry at High(I)." },
  { id:"ec31", label:"EC31 — Higher High Confirmation", category:"Structure", requires:"High, BUY_signal", text:"THEORETICAL DEFINITION: After a bullish crossover on T, requires the next trading day (T+1) to form a higher high than T. A higher high is direct structural confirmation that buyers are in control.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND High(T+1) > High(T) THEN Entry at High(T+1)." },
  { id:"ec32", label:"EC32 — Higher High + Volume Confirmation", category:"Structure", requires:"High, Volume, BUY_signal", text:"THEORETICAL DEFINITION: Extends EC31 by requiring the higher high on T+1 to also be accompanied by rising volume versus T. Dual confirmation of both price structure and participation.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND High(T+1)>High(T) AND Volume(T+1)>Volume(T) THEN Entry at High(T+1)." },
  { id:"ec33", label:"EC33 — Multi-Day Higher High Sequence", category:"Structure", requires:"High, BUY_signal", text:"THEORETICAL DEFINITION: Requires two consecutive higher highs after the crossover — High(T+1)>High(T) AND High(T+2)>High(T+1). Eliminates one-day breakout fakeouts.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND High(T+1)>High(T) AND High(T+2)>High(T+1) THEN Entry at High(T+2)." },
  { id:"ec34", label:"EC34 — Structure Break Confirmation", category:"Structure", requires:"High, BUY_signal", text:"THEORETICAL DEFINITION: Requires price to break above a recent swing high — the highest high over the last 10 trading days — after the crossover. Breaking a swing high is the most powerful structural signal.\n\nLOGICAL RULE: swing_high = max(High[T-9:T]). Find B > T where High(B) > swing_high. Entry at swing_high." },
  { id:"ec35", label:"EC35 — Composite Confirmation Rule", category:"Composite", requires:"High, Volume, SMA_200, Close, BUY_signal", text:"THEORETICAL DEFINITION: The highest-quality entry rule — a composite of three independent filters all applied simultaneously: (1) Next day higher high, (2) Volume rising, (3) Price above SMA_200. All must be true at once.\n\nLOGICAL RULE: IF BUY_signal(T)=1 AND High(T+1)>High(T) AND Volume(T+1)>Volume(T) AND Close(T)>SMA_200(T) THEN Entry at High(T+1)." },
];

const ALL_EXIT = [
  { id:"gd2a", label:"GD2-A — Gap Down Below Prior Low (First Gap After Entry)", category:"Gap Down", requires:"Date, Open, High, Low, Close, Volume, Entry_Date", text:"PRIMARY EXIT TRIGGER: After entry, scan each subsequent day D. A gap-down is triggered when Open(D) < Low(D-1). EXECUTION RULE: On the FIRST day D after entry where Open(D) < Low(D-1) → Exit at Open(D).\n\nFIRST OCCURRENCE LOGIC: Only the first qualifying gap-down after entry triggers the exit.\n\nTIME EXIT FALLBACK (MANDATORY): Exit at Close(N) where N = EntryDate + N trading days, for N in {7, 11, 15, 21, 28, 60}.\n\nEXAMPLE: Entry on 5 Jan. On 12 Jan: Open=98, Prior Low(11 Jan)=101. Since 98 < 101 → Exit at 98." },
  { id:"gd2b", label:"GD2-B — Gap Down Below Prior Low (Any Gap During Trade)", category:"Gap Down", requires:"Date, Open, High, Low, Close, Volume, Entry_Date", text:"PRIMARY EXIT TRIGGER: For every day D after entry, evaluate Open(D) < Low(D-1). If true on ANY day → Exit at Open(D).\n\nDIFFERENCE FROM GD2-A: GD2-B treats each gap-down as an independent fresh exit signal throughout the entire active period.\n\nTIME EXIT FALLBACK (MANDATORY): Exit at Close(N) where N = EntryDate + {7, 11, 15, 21, 28, 60} trading days." },
  { id:"gd3a", label:"GD3-A — Gap Down After New High (First Event)", category:"Gap Down", requires:"Date, Open, High, Low, Close, Volume, Entry_Date", text:"PRIMARY EXIT TRIGGER: Two-phase logic:\nPhase 1 — Peak Detection: Once High(D) > Entry_Price, Phase 2 activates.\nPhase 2 — Gap-Down Detection: After peak is established, first day G where Open(G) < Low(G-1) → Exit at Open(G).\n\nFIRST OCCURRENCE LOGIC: Only the FIRST qualifying gap-down after peak triggers exit.\n\nTIME EXIT FALLBACK (MANDATORY): Exit at Close(N) for N in {7, 11, 15, 21, 28, 60}." },
  { id:"gd3b", label:"GD3-B — Gap Down After New High (Any Event)", category:"Gap Down", requires:"Date, Open, High, Low, Close, Volume, Entry_Date", text:"PRIMARY EXIT TRIGGER: Same two-phase structure as GD3-A but triggers on ANY gap-down event after the peak — not just the first one.\n\nDIFFERENCE FROM GD3-A: GD3-B re-arms after each gap event, providing continuous profit protection after each new high.\n\nTIME EXIT FALLBACK (MANDATORY): Exit at Close(N) for N in {7, 11, 15, 21, 28, 60}." },
  { id:"vc1a", label:"VC1-A — Volume Spike on Red Candle (Volume > Previous Day)", category:"Volume Spike", requires:"Date, Open, High, Low, Close, Volume, Entry_Date", text:"PRIMARY EXIT TRIGGER: Close(D) < Open(D) (red candle) AND Volume(D) > Volume(D-1). Both true → Exit at Open(D+1).\n\nVOLUME THRESHOLD: Volume(D) > Volume(D-1). Loosest threshold in the VC1 family.\n\nTIME EXIT FALLBACK (MANDATORY): Exit at Close(N) for N in {7, 11, 15, 21, 28, 60}.\n\nEXAMPLE: Red candle on 12 Jan. Volume expanded. Exit at Open(13 Jan)." },
  { id:"vc1b", label:"VC1-B — Volume Spike on Red Candle (Volume > 5-Day Average)", category:"Volume Spike", requires:"Date, Open, High, Low, Close, Volume, Entry_Date", text:"PRIMARY EXIT TRIGGER: Close(D) < Open(D) (red candle) AND Volume(D) > mean(Volume[D-5:D-1]). Both true → Exit at Open(D+1).\n\nVOLUME THRESHOLD: Volume(D) > 5-day average. More robust than single-day comparison.\n\nTIME EXIT FALLBACK (MANDATORY): Exit at Close(N) for N in {7, 11, 15, 21, 28, 60}." },
  { id:"vc1c", label:"VC1-C — Volume Spike on Red Candle (Volume >= 1.5x Average)", category:"Volume Spike", requires:"Date, Open, High, Low, Close, Volume, Entry_Date", text:"PRIMARY EXIT TRIGGER: Close(D) < Open(D) (red candle) AND Volume(D) >= 1.5 × mean(Volume[D-20:D-1]). Both true → Exit at Open(D+1).\n\nVOLUME THRESHOLD: Volume >= 1.5x 20-day average. Hardest threshold — only the most extreme selling events trigger.\n\nTIME EXIT FALLBACK (MANDATORY): Exit at Close(N) for N in {7, 11, 15, 21, 28, 60}." },
  { id:"vc2a", label:"VC2-A — Volume Collapse After Breakout (Volume < Previous Day)", category:"Volume Collapse", requires:"Date, Open, High, Low, Close, Volume, Entry_Date", text:"PRIMARY EXIT TRIGGER: Volume(D) < Volume(D-1). If true → Exit at Open(D+1).\n\nNOTE: Most sensitive collapse trigger — captures early momentum failure but may trigger on normal volume fluctuation.\n\nTIME EXIT FALLBACK (MANDATORY): Exit at Close(N) for N in {7, 11, 15, 21, 28, 60}." },
  { id:"vc2b", label:"VC2-B — Volume Collapse After Breakout (Volume < 5-Day Average)", category:"Volume Collapse", requires:"Date, Open, High, Low, Close, Volume, Entry_Date", text:"PRIMARY EXIT TRIGGER: Volume(D) < mean(Volume[D-5:D-1]). If volume falls below 5-day average → Exit at Open(D+1).\n\nVOLUME THRESHOLD: Volume(D) < 5-day average. More reliable than single-day comparison.\n\nTIME EXIT FALLBACK (MANDATORY): Exit at Close(N) for N in {7, 11, 15, 21, 28, 60}." },
  { id:"vc2c", label:"VC2-C — Volume Collapse After Breakout (Volume <= 50% of Average)", category:"Volume Collapse", requires:"Date, Open, High, Low, Close, Volume, Entry_Date", text:"PRIMARY EXIT TRIGGER: Volume(D) <= 0.5 × mean(Volume[D-20:D-1]). If volume is at or below 50% of 20-day average → Exit at Open(D+1).\n\nVOLUME THRESHOLD: Volume <= 50% of 20-day average. Strictest collapse filter — rare but very high confidence when triggered.\n\nTIME EXIT FALLBACK (MANDATORY): Exit at Close(N) for N in {7, 11, 15, 21, 28, 60}." },
];

// ─── HELPERS ─────────────────────────────────────────────────────────────────

// FIX #6: use .split().join() to replace ALL occurrences of each placeholder
function fillPrompt(template, csvProfile, direction, entryConditions, selectedEntry, exitConditions, selectedExit) {
  const eItems = entryConditions.filter(c => selectedEntry.includes(c.id));
  const xItems = exitConditions.filter(c => selectedExit.includes(c.id));
  const allCols = [...csvProfile.fixedCols, ...csvProfile.indicatorCols];
  const csvProfileText = `Load the provided CSV file with ${csvProfile.rows.toLocaleString()} rows and ${allCols.length} columns:\n${allCols.join(", ")}.`;
  const entryText = eItems.map((c, i) => `${i + 1}. ${c.text}`).join(" ");
  const exitText  = xItems.map((c, i) => `${i + 1}. ${c.text}`).join(" ");
  return template
    .split("{{CSV_PROFILE}}").join(csvProfileText)
    .split("{{TRADE_DIRECTION}}").join(direction)
    .split("{{ENTRY_CONDITIONS}}").join(entryText)
    .split("{{EXIT_CONDITIONS}}").join(exitText);
}

function groupByCategory(arr) {
  return arr.reduce((acc, c) => {
    (acc[c.category] = acc[c.category] || []).push(c);
    return acc;
  }, {});
}

// Download helper — anchor must be appended to document.body before .click()
// otherwise sandboxed iframe environments silently fail with a broken-file icon.
function downloadText(content, filename) {
  try {
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href     = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (err) {
    // Fallback: open text in new tab so the user can save manually
    const tab = window.open("", "_blank");
    if (tab) {
      tab.document.write("<pre style='font-family:monospace;white-space:pre-wrap'>" + content.replace(/</g, "&lt;") + "</pre>");
      tab.document.title = filename;
    }
  }
}
// ─── GLOBAL CSS ──────────────────────────────────────────────────────────────

const globalCss = `
  @import url('https://fonts.googleapis.com/css2?family=Space+Mono:ital,wght@0,400;0,700;1,400&display=swap');
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #080b0f; font-family: 'Space Mono', monospace; color: #c9d1d9; }
  ::-webkit-scrollbar { width: 4px; height: 4px; }
  ::-webkit-scrollbar-track { background: #0f1318; }
  ::-webkit-scrollbar-thumb { background: #1e2530; border-radius: 2px; }
  ::-webkit-scrollbar-thumb:hover { background: #2a3545; }
  @keyframes fadeInUp { from { opacity:0; transform:translateY(16px); } to { opacity:1; transform:translateY(0); } }
  @keyframes shake { 0%,100%{transform:translateX(0)} 20%{transform:translateX(-8px)} 40%{transform:translateX(8px)} 60%{transform:translateX(-5px)} 80%{transform:translateX(5px)} }
  @keyframes pulseGlow { 0%,100%{box-shadow:0 0 0 0 rgba(0,255,157,0)} 50%{box-shadow:0 0 30px 4px rgba(0,255,157,0.1)} }
  .lock-card { animation: fadeInUp 0.45s ease, pulseGlow 3.5s ease-in-out infinite; }
  .lock-card.shake { animation: shake 0.45s ease !important; }
`;

// ─── STYLE TOKENS ────────────────────────────────────────────────────────────

const S = {
  app:    { minHeight: "100vh", background: "#080b0f", paddingBottom: 60 },
  main:   { maxWidth: 980, margin: "0 auto", padding: "28px 32px" },
  grid2:  { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 },
  section:{ marginBottom: 28 },
  header: { borderBottom: "1px solid #1e2530", padding: "18px 32px", display: "flex", alignItems: "center", gap: 12, background: "rgba(8,11,15,0.96)", position: "sticky", top: 0, zIndex: 100, backdropFilter: "blur(12px)" },
  logo:   { fontSize: 22, fontWeight: 800, color: "#fff", letterSpacing: -0.5 },
  badge:  { fontSize: 10, fontWeight: 700, letterSpacing: 3, color: "#00ff9d", padding: "2px 8px", border: "1px solid rgba(0,255,157,0.35)", borderRadius: 3 },
  sub:    { fontSize: 10, color: "#3a4555", letterSpacing: 1.5, marginLeft: "auto" },
  tabs:   { display: "flex", padding: "0 32px", borderBottom: "1px solid #1a2030", background: "#080b0f", overflowX: "auto" },
  tab: (active) => ({ padding: "12px 18px", fontSize: 11, fontWeight: 700, letterSpacing: 1.5, cursor: "pointer", border: "none", background: "none", color: active ? "#00ff9d" : "#3a4555", borderBottom: active ? "2px solid #00ff9d" : "2px solid transparent", fontFamily: "'Space Mono',monospace", transition: "color 0.15s", textTransform: "uppercase", whiteSpace: "nowrap" }),
  label:  { fontSize: 10, color: "#3a4555", letterSpacing: 2.5, fontWeight: 700, textTransform: "uppercase", marginBottom: 8, display: "block" },
  input:  { width: "100%", background: "#0c1016", color: "#c9d1d9", border: "1px solid #1e2530", borderRadius: 4, padding: "9px 12px", fontSize: 12, fontFamily: "'Space Mono',monospace", outline: "none" },
  textarea: { width: "100%", background: "#0c1016", color: "#c9d1d9", border: "1px solid #1e2530", borderRadius: 4, padding: "10px 12px", fontSize: 11, fontFamily: "'Space Mono',monospace", outline: "none", resize: "vertical", lineHeight: 1.8 },
  checkbox: { accentColor: "#00ff9d", width: 14, height: 14, marginTop: 2, cursor: "pointer", flexShrink: 0 },
  radio:  { accentColor: "#00ff9d", cursor: "pointer" },
  btn: (v = "primary") => ({ padding: "9px 18px", fontSize: 11, fontWeight: 700, letterSpacing: 1.5, border: v === "primary" ? "none" : "1px solid #1e2530", borderRadius: 4, cursor: "pointer", fontFamily: "'Space Mono',monospace", textTransform: "uppercase", background: v === "primary" ? "#00ff9d" : "#0c1016", color: v === "primary" ? "#000" : "#7a8a9a", transition: "all 0.15s" }),
  btnDanger: { padding: "4px 10px", fontSize: 11, fontWeight: 700, border: "1px solid rgba(255,77,109,0.3)", borderRadius: 3, cursor: "pointer", fontFamily: "'Space Mono',monospace", background: "rgba(255,77,109,0.06)", color: "#ff4d6d" },
  card:   { background: "#0c1016", border: "1px solid #1a2030", borderRadius: 6, padding: "12px 16px", marginBottom: 8 },
  tipBox: { background: "rgba(0,255,157,0.03)", border: "1px solid rgba(0,255,157,0.15)", borderRadius: 6, padding: "12px 16px", fontSize: 11, color: "#5a8060", lineHeight: 1.9, marginBottom: 16 },
  warnBox:{ background: "rgba(255,180,0,0.04)", border: "1px solid rgba(255,180,0,0.2)", borderRadius: 6, padding: "10px 14px", fontSize: 11, color: "#b89a40", lineHeight: 1.8, marginBottom: 12 },
  previewBox: { background: "#060e06", border: "1px solid rgba(0,255,157,0.25)", borderRadius: 6, padding: "16px 20px", fontSize: 12, lineHeight: 2.1 },
  divider:{ borderColor: "#1a2030", margin: "24px 0" },
  catHeader: (type) => ({ fontSize: 10, letterSpacing: 2, fontWeight: 700, textTransform: "uppercase", margin: "18px 0 8px", padding: "6px 12px", color: type === "entry" ? "#00ff9d" : "#ff4d6d", background: type === "entry" ? "rgba(0,255,157,0.05)" : "rgba(255,77,109,0.05)", borderLeft: type === "entry" ? "3px solid #00ff9d" : "3px solid #ff4d6d", borderRadius: 2 }),
  pill: (color) => ({ display: "inline-block", fontSize: 9, letterSpacing: 1.5, fontWeight: 700, padding: "2px 8px", borderRadius: 3, textTransform: "uppercase", background: color === "green" ? "rgba(0,255,157,0.1)" : "rgba(255,77,109,0.1)", color: color === "green" ? "#00ff9d" : "#ff4d6d", border: `1px solid ${color === "green" ? "rgba(0,255,157,0.25)" : "rgba(255,77,109,0.25)"}`, marginRight: 6 }),
  successMsg: { fontSize: 11, color: "#00ff9d", padding: "8px 12px", background: "rgba(0,255,157,0.06)", border: "1px solid rgba(0,255,157,0.2)", borderRadius: 4, marginTop: 10 },
  infoMsg:{ fontSize: 11, color: "#6a7a8a", padding: "10px 14px", background: "#0c1016", border: "1px solid #1a2030", borderRadius: 4, marginTop: 10 },
  searchWrap: { position: "relative", marginBottom: 20 },
  searchIcon: { position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "#3a4555", fontSize: 13, pointerEvents: "none" },
  searchInput: { width: "100%", background: "#0c1016", color: "#c9d1d9", border: "1px solid #1a2030", borderRadius: 4, padding: "9px 12px 9px 34px", fontSize: 12, fontFamily: "'Space Mono',monospace", outline: "none" },
};

// ─── PASSWORD GATE ────────────────────────────────────────────────────────────

function PasswordGate({ onUnlock }) {
  const [input,    setInput]    = useState("");
  const [error,    setError]    = useState(false);
  const [shake,    setShake]    = useState(false);
  const [show,     setShow]     = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [locked,   setLocked]   = useState(false);
  const [countdown,setCountdown]= useState(0);

  // Lockout for 30s after 5 failed attempts
  useEffect(() => {
    if (!locked) return;
    setCountdown(30);
    const iv = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) { clearInterval(iv); setLocked(false); setAttempts(0); return 0; }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(iv);
  }, [locked]);

  const attempt = useCallback(() => {
    if (locked) return;
    if (input === CORRECT_PASSWORD) {
      onUnlock();
    } else {
      const next = attempts + 1;
      setAttempts(next);
      setError(true);
      setShake(true);
      setInput("");
      setTimeout(() => setShake(false), 500);
      setTimeout(() => setError(false), 2500);
      if (next >= 5) setLocked(true);
    }
  }, [input, attempts, locked, onUnlock]);

  return (
    <>
      <style>{globalCss}</style>
      <div style={{ minHeight: "100vh", background: "#080b0f", display: "flex", alignItems: "center", justifyContent: "center", backgroundImage: "radial-gradient(ellipse at 50% 40%, rgba(0,255,157,0.04) 0%, transparent 70%)" }}>
        <div className={`lock-card${shake ? " shake" : ""}`} style={{ background: "#0c1016", border: "1px solid #1e2530", borderRadius: 10, padding: "44px 40px", width: 380, textAlign: "center" }}>

          <div style={{ width: 54, height: 54, borderRadius: "50%", background: "rgba(0,255,157,0.07)", border: "1px solid rgba(0,255,157,0.2)", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 24px", fontSize: 24 }}>
            {locked ? "🔐" : "🔒"}
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "#fff", letterSpacing: -0.5, marginBottom: 4 }}>
            StrategyBuilder <span style={{ color: "#00ff9d" }}>PRO</span>
          </div>
          <div style={{ fontSize: 10, color: "#3a4555", letterSpacing: 2.5, textTransform: "uppercase", marginBottom: 28 }}>Access Protected</div>

          {locked ? (
            <div style={{ background: "rgba(255,77,109,0.07)", border: "1px solid rgba(255,77,109,0.25)", borderRadius: 6, padding: "14px 16px", fontSize: 12, color: "#ff4d6d", lineHeight: 1.9 }}>
              🔐 Too many failed attempts.<br />
              <span style={{ fontSize: 11, color: "#a05060" }}>Try again in <strong style={{ color: "#ff4d6d" }}>{countdown}s</strong></span>
            </div>
          ) : (
            <>
              <div style={{ position: "relative", marginBottom: 14 }}>
                <input
                  type={show ? "text" : "password"}
                  value={input}
                  onChange={e => { setInput(e.target.value); setError(false); }}
                  onKeyDown={e => e.key === "Enter" && attempt()}
                  placeholder="Enter password"
                  autoFocus
                  style={{ width: "100%", background: "#080b0f", color: "#c9d1d9", border: `1px solid ${error ? "#ff4d6d" : "#1e2530"}`, borderRadius: 5, padding: "11px 40px 11px 14px", fontSize: 13, fontFamily: "'Space Mono',monospace", outline: "none", transition: "border-color 0.2s", letterSpacing: show ? "normal" : "0.15em" }}
                />
                <button onClick={() => setShow(s => !s)} style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "#3a4555", fontSize: 15 }}>
                  {show ? "🙈" : "👁"}
                </button>
              </div>
              <div style={{ height: 22, fontSize: 11, color: "#ff4d6d", marginBottom: 14, opacity: error ? 1 : 0, transition: "opacity 0.2s" }}>
                ✕ Incorrect password.{attempts > 1 ? ` (${5 - attempts} attempt${5 - attempts !== 1 ? "s" : ""} left)` : ""}
              </div>
              <button onClick={attempt} disabled={!input} style={{ width: "100%", padding: "11px 0", fontSize: 12, fontWeight: 700, letterSpacing: 2, textTransform: "uppercase", border: "none", borderRadius: 5, cursor: input ? "pointer" : "not-allowed", fontFamily: "'Space Mono',monospace", background: input ? "#00ff9d" : "#0f1a14", color: input ? "#000" : "#2a4535", transition: "all 0.2s" }}>
                Unlock →
              </button>
            </>
          )}
          <div style={{ marginTop: 24, fontSize: 10, color: "#1e2530", letterSpacing: 1 }}>STRATEGYBUILDER PRO · RESTRICTED ACCESS</div>
        </div>
      </div>
    </>
  );
}

// ─── COND CARD ────────────────────────────────────────────────────────────────

// FIX #2: checked defaults to false — no uncontrolled checkbox warning
// FIX #14: "…" only appended when text is actually longer than 200 chars
function CondCard({ cond, type, checked = false, onToggle, onDelete }) {
  const [open, setOpen] = useState(false);
  const needsTruncation = cond.text.length > 200;
  const preview = needsTruncation ? cond.text.substring(0, 200) + "…" : cond.text;

  return (
    <div style={{ ...S.card, borderColor: onToggle ? (checked ? (type === "entry" ? "rgba(0,255,157,0.3)" : "rgba(255,77,109,0.3)") : "#1a2030") : "#1a2030" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        {onToggle && (
          <input type="checkbox" style={S.checkbox} checked={checked} onChange={() => onToggle(cond.id)} />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#fff" }}>{cond.label}</span>
            <span style={S.pill(type === "entry" ? "green" : "red")}>{cond.category}</span>
          </div>
          {cond.requires && (
            <div style={{ fontSize: 10, color: "#2a4a2a", marginTop: 3 }}>📌 {cond.requires}</div>
          )}
          <div style={{ fontSize: 11, color: "#5a6a7a", marginTop: 5, lineHeight: 1.75, whiteSpace: "pre-line" }}>
            {open ? cond.text : preview}
          </div>
          {needsTruncation && (
            <button onClick={() => setOpen(o => !o)} style={{ marginTop: 6, fontSize: 10, color: "#3a5a4a", background: "none", border: "none", cursor: "pointer", fontFamily: "'Space Mono',monospace", letterSpacing: 1 }}>
              {open ? "▲ COLLAPSE" : "▼ EXPAND"}
            </button>
          )}
        </div>
        {onDelete && (
          <button style={S.btnDanger} onClick={() => onDelete(cond.id)}>✕</button>
        )}
      </div>
    </div>
  );
}

// ─── TAB 0 — CSV PROFILE ─────────────────────────────────────────────────────

const FIXED_COLS = ["Date","Time","open","high","low","close","volume"];

function TabCSV({ csvProfile, setCsvProfile }) {
  // FIX #4: re-sync local fields whenever parent csvProfile is updated externally
  const [manualIndicators, setManualIndicators] = useState(csvProfile.indicatorCols.join(", "));
  const [profileName,      setProfileName]      = useState(csvProfile.name);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    setManualIndicators(csvProfile.indicatorCols.join(", "));
    setProfileName(csvProfile.name);
  }, [csvProfile]);

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      // FIX #9: strip \r before splitting; filter truly empty lines for accurate count
      const lines      = ev.target.result.split("\n").map(l => l.replace(/\r/g, "")).filter(l => l.trim() !== "");
      const header     = lines[0].split(",").map(s => s.trim().replace(/"/g, ""));
      const nRows      = lines.length - 1;
      const fixedFound = header.filter(c => FIXED_COLS.map(f => f.toLowerCase()).includes(c.toLowerCase()));
      const indicators = header.filter(c => !FIXED_COLS.map(f => f.toLowerCase()).includes(c.toLowerCase()));
      setCsvProfile({ rows: nRows, fixedCols: fixedFound, indicatorCols: indicators, name: file.name.replace(/\.csv$/i, "") });
      setMsg(`✓ Detected: ${nRows.toLocaleString()} rows · ${header.length} columns · ${indicators.length} indicator column${indicators.length !== 1 ? "s" : ""}`);
    };
    reader.readAsText(file);
  };

  const saveManual = () => {
    const indicators = manualIndicators.split(",").map(s => s.trim()).filter(Boolean);
    setCsvProfile({ ...csvProfile, indicatorCols: indicators, name: profileName.trim() || "Custom Profile" });
    setMsg("✓ Profile saved.");
    setTimeout(() => setMsg(""), 3000);
  };

  return (
    <div>
      <div style={S.tipBox}>
        📂 Set up your CSV file profile here. The app auto-fills column names, row count, and column count into the generated prompt — so you never need to edit that section manually.
      </div>
      <span style={S.label}>Option A — Upload Your CSV File (Auto-Detect)</span>
      <input type="file" accept=".csv" onChange={handleFileUpload}
        style={{ fontSize: 11, color: "#7a8a9a", background: "#0c1016", border: "1px solid #1a2030", borderRadius: 4, padding: "8px 12px", cursor: "pointer", fontFamily: "'Space Mono',monospace", display: "block", marginBottom: 12, width: "100%" }}
      />
      {msg && <div style={S.successMsg}>{msg}</div>}

      <div style={{ ...S.card, borderColor: "rgba(0,255,157,0.2)", marginTop: 12, marginBottom: 24, fontSize: 11, lineHeight: 2 }}>
        <div style={{ color: "#00ff9d", fontWeight: 700, marginBottom: 6 }}>Current Profile: <span style={{ color: "#fff" }}>{csvProfile.name}</span></div>
        <div><span style={{ color: "#3a4555" }}>Rows: </span><span style={{ color: "#fff" }}>{csvProfile.rows.toLocaleString()}</span></div>
        <div><span style={{ color: "#3a4555" }}>Fixed Columns: </span><span style={{ color: "#7ecf7e" }}>{csvProfile.fixedCols.join(", ") || "—"}</span></div>
        <div><span style={{ color: "#3a4555" }}>Indicator Columns: </span><span style={{ color: "#00ff9d" }}>{csvProfile.indicatorCols.join(", ") || "None"}</span></div>
        <div><span style={{ color: "#3a4555" }}>Total Columns: </span><span style={{ color: "#fff" }}>{csvProfile.fixedCols.length + csvProfile.indicatorCols.length}</span></div>
      </div>

      <hr style={S.divider} />
      <span style={S.label}>Option B — Enter Manually</span>
      <div style={S.grid2}>
        <div>
          <span style={{ ...S.label, marginBottom: 5 }}>Number of Rows</span>
          <input style={S.input} type="number" min="1" value={csvProfile.rows}
            onChange={e => setCsvProfile({ ...csvProfile, rows: Math.max(1, parseInt(e.target.value) || 1) })} />
        </div>
        <div>
          <span style={{ ...S.label, marginBottom: 5 }}>Profile Name</span>
          <input style={S.input} value={profileName} onChange={e => setProfileName(e.target.value)} placeholder="e.g. NIFTY_SMA_20_50" />
        </div>
      </div>
      <div style={{ marginTop: 12 }}>
        <span style={{ ...S.label, marginBottom: 5 }}>Indicator / Signal Columns (comma-separated)</span>
        <input style={S.input} value={manualIndicators} onChange={e => setManualIndicators(e.target.value)} placeholder="e.g. SMA_20, SMA_50, BUY_20_50" />
      </div>
      <div style={{ marginTop: 8, fontSize: 10, color: "#3a4555", lineHeight: 1.8 }}>
        Fixed columns (always included): <code style={{ color: "#5a8060" }}>Date, Time, open, high, low, close, volume</code>
      </div>
      <button style={{ ...S.btn(), marginTop: 14 }} onClick={saveManual}>💾 Save Manual Profile</button>
    </div>
  );
}

// ─── TAB 1 — BUILD ────────────────────────────────────────────────────────────

function TabBuild({ direction, setDirection, selectedEntry, setSelectedEntry, selectedExit, setSelectedExit, entryConditions, exitConditions, basePrompt, csvProfile }) {
  const entryGroups = groupByCategory(entryConditions);
  const exitGroups  = groupByCategory(exitConditions);
  const [copyMsg, setCopyMsg] = useState("");

  // FIX #3: toggle handlers use only the setter, dead `arr` param removed
  const toggleEntry = (id) => setSelectedEntry(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const toggleExit  = (id) => setSelectedExit( prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  const isReady = direction.trim() && selectedEntry.length > 0 && selectedExit.length > 0;
  const prompt  = isReady ? fillPrompt(basePrompt, csvProfile, direction, entryConditions, selectedEntry, exitConditions, selectedExit) : "";
  const missing = [!direction.trim() && "Trade Direction", !selectedEntry.length && "Entry Condition", !selectedExit.length && "Exit Condition"].filter(Boolean);

  return (
    <div>
      {/* 01 Direction */}
      <div style={S.section}>
        <span style={S.label}>01 — Trade Direction</span>
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
          {["LONG","SHORT","BOTH"].map(d => (
            <label key={d} style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 12, fontWeight: 700, color: direction === d ? "#00ff9d" : "#4a5568" }}>
              <input type="radio" name="direction" value={d} checked={direction === d} onChange={() => setDirection(d)} style={S.radio} />
              {d}
            </label>
          ))}
        </div>
        <div style={{ marginTop: 10 }}>
          <span style={{ fontSize: 10, color: "#3a4555" }}>Or type a custom direction:</span>
          <input style={{ ...S.input, marginTop: 6 }} placeholder="e.g. LONG ONLY, BOTH DIRECTIONS" value={direction} onChange={e => setDirection(e.target.value)} />
        </div>
      </div>

      <hr style={S.divider} />

      {/* 02 Entry */}
      <div style={S.section}>
        <span style={S.label}>02 — Entry Conditions ({selectedEntry.length} selected)</span>
        {/* FIX #13: empty-state when all conditions deleted */}
        {entryConditions.length === 0 ? (
          <div style={S.warnBox}>⚠ No entry conditions available. Add some in the <strong>＋ Add Condition</strong> tab.</div>
        ) : (
          Object.entries(entryGroups).map(([cat, conds]) => (
            <div key={cat}>
              <div style={S.catHeader("entry")}>{cat}</div>
              {conds.map(c => <CondCard key={c.id} cond={c} type="entry" checked={selectedEntry.includes(c.id)} onToggle={toggleEntry} />)}
            </div>
          ))
        )}
      </div>

      <hr style={S.divider} />

      {/* 03 Exit */}
      <div style={S.section}>
        <span style={S.label}>03 — Exit Conditions ({selectedExit.length} selected)</span>
        {exitConditions.length === 0 ? (
          <div style={S.warnBox}>⚠ No exit conditions available. Add some in the <strong>＋ Add Condition</strong> tab.</div>
        ) : (
          Object.entries(exitGroups).map(([cat, conds]) => (
            <div key={cat}>
              <div style={S.catHeader("exit")}>{cat}</div>
              {conds.map(c => <CondCard key={c.id} cond={c} type="exit" checked={selectedExit.includes(c.id)} onToggle={toggleExit} />)}
            </div>
          ))
        )}
      </div>

      <hr style={S.divider} />

      {/* 04/05 Preview & Output */}
      {isReady ? (
        <>
          <div style={S.section}>
            <span style={S.label}>04 — Strategy Preview</span>
            <div style={S.previewBox}>
              <div style={{ color: "#fff", fontWeight: 700, marginBottom: 10 }}>Strategy Specifications:-</div>
              <div><span style={{ color: "#3a4555" }}>Direction:- </span><span style={{ color: "#00ff9d", fontWeight: 700 }}>{direction}</span></div>
              <div style={{ marginTop: 6 }}>
                <span style={{ color: "#3a4555" }}>Entry ({selectedEntry.length} condition{selectedEntry.length !== 1 ? "s" : ""}):-</span>{" "}
                <span style={{ color: "#7ecf7e" }}>{entryConditions.filter(c => selectedEntry.includes(c.id)).map(c => c.label).join(" | ")}</span>
              </div>
              <div style={{ marginTop: 6 }}>
                <span style={{ color: "#3a4555" }}>Exit ({selectedExit.length} condition{selectedExit.length !== 1 ? "s" : ""}):-</span>{" "}
                <span style={{ color: "#f4a0a0" }}>{exitConditions.filter(c => selectedExit.includes(c.id)).map(c => c.label).join(" | ")}</span>
              </div>
            </div>
          </div>
          <div style={S.section}>
            <span style={S.label}>05 — Full Prompt Output</span>
            <textarea style={{ ...S.textarea, height: 300 }} value={prompt} readOnly />
            <div style={{ display: "flex", gap: 10, marginTop: 10, flexWrap: "wrap", alignItems: "center" }}>
              <button style={S.btn()}
                onClick={() => downloadText(prompt, `strategy_prompt_${direction.toLowerCase().replace(/\s+/g, "_")}.txt`)}>
                ⬇ Download as .txt
              </button>
              <button style={S.btn("secondary")}
                onClick={() => {
                  navigator.clipboard.writeText(prompt)
                    .then(() => setCopyMsg("✓ Copied to clipboard!"))
                    .catch(() => setCopyMsg("⚠ Copy failed — use Ctrl+A / Ctrl+C in the box above."));
                  setTimeout(() => setCopyMsg(""), 3000);
                }}>
                ⎘ Copy to Clipboard
              </button>
              {copyMsg && <span style={{ fontSize: 11, color: copyMsg.startsWith("✓") ? "#00ff9d" : "#b89a40" }}>{copyMsg}</span>}
            </div>
            <div style={{ fontSize: 10, color: "#3a4555", marginTop: 8 }}>
              💡 If download shows a broken file icon, use <strong style={{ color: "#5a7060" }}>Copy to Clipboard</strong> instead — some browsers block downloads inside embedded apps.
            </div>
          </div>
        </>
      ) : (
        <div style={S.infoMsg}>⚠ Complete these steps to generate your prompt: <strong>{missing.join(", ")}</strong></div>
      )}
    </div>
  );
}

// ─── TAB 2 — LIBRARY ─────────────────────────────────────────────────────────

function TabLibrary({ entryConditions, exitConditions, setEntryConditions, setExitConditions, setSelectedEntry, setSelectedExit }) {
  const [search, setSearch] = useState("");

  const filter = (arr) => !search.trim() ? arr : arr.filter(c =>
    c.label.toLowerCase().includes(search.toLowerCase()) ||
    c.text.toLowerCase().includes(search.toLowerCase()) ||
    c.category.toLowerCase().includes(search.toLowerCase())
  );

  // FIX #8: deleting a condition simultaneously removes it from selectedEntry/selectedExit
  const deleteEntry = (id) => { setEntryConditions(p => p.filter(c => c.id !== id)); setSelectedEntry(p => p.filter(x => x !== id)); };
  const deleteExit  = (id) => { setExitConditions( p => p.filter(c => c.id !== id)); setSelectedExit( p => p.filter(x => x !== id)); };

  const fEntry = filter(entryConditions);
  const fExit  = filter(exitConditions);

  return (
    <div>
      <div style={S.searchWrap}>
        <span style={S.searchIcon}>🔍</span>
        <input style={S.searchInput} placeholder="Search by name, category or text…" value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      <div style={{ color: "#00ff9d", fontSize: 10, letterSpacing: 2, fontWeight: 700, marginBottom: 10, textTransform: "uppercase" }}>
        Entry Conditions ({fEntry.length} / {entryConditions.length})
      </div>
      {entryConditions.length === 0 ? (
        <div style={S.warnBox}>⚠ All entry conditions deleted. Use <strong>＋ Add Condition</strong> to restore them.</div>
      ) : fEntry.length === 0 ? (
        <div style={{ fontSize: 11, color: "#3a4555", padding: "8px 0" }}>No matching entry conditions.</div>
      ) : (
        Object.entries(groupByCategory(fEntry)).map(([cat, conds]) => (
          <div key={cat}>
            <div style={S.catHeader("entry")}>{cat}</div>
            {conds.map(c => <CondCard key={c.id} cond={c} type="entry" onDelete={deleteEntry} />)}
          </div>
        ))
      )}

      <hr style={{ ...S.divider, marginTop: 28 }} />

      <div style={{ color: "#ff4d6d", fontSize: 10, letterSpacing: 2, fontWeight: 700, marginBottom: 10, textTransform: "uppercase" }}>
        Exit Conditions ({fExit.length} / {exitConditions.length})
      </div>
      {exitConditions.length === 0 ? (
        <div style={S.warnBox}>⚠ All exit conditions deleted. Use <strong>＋ Add Condition</strong> to restore them.</div>
      ) : fExit.length === 0 ? (
        <div style={{ fontSize: 11, color: "#3a4555", padding: "8px 0" }}>No matching exit conditions.</div>
      ) : (
        Object.entries(groupByCategory(fExit)).map(([cat, conds]) => (
          <div key={cat}>
            <div style={S.catHeader("exit")}>{cat}</div>
            {conds.map(c => <CondCard key={c.id} cond={c} type="exit" onDelete={deleteExit} />)}
          </div>
        ))
      )}
    </div>
  );
}

// ─── TAB 3 — ADD CONDITION ────────────────────────────────────────────────────

function TabAdd({ entryConditions, exitConditions, setEntryConditions, setExitConditions }) {
  const [type,     setType]     = useState("entry");
  const [label,    setLabel]    = useState("");
  const [category, setCategory] = useState("");
  const [requires, setRequires] = useState("");
  const [text,     setText]     = useState("");
  const [msg,      setMsg]      = useState({ text: "", ok: true });

  const canSave = label.trim() !== "" && text.trim() !== "";

  // FIX #10: check for duplicate labels before saving
  const isDuplicate = (lbl) => {
    const pool = type === "entry" ? entryConditions : exitConditions;
    return pool.some(c => c.label.trim().toLowerCase() === lbl.trim().toLowerCase());
  };

  const save = () => {
    if (!canSave) return;
    if (isDuplicate(label)) {
      setMsg({ text: `⚠ A ${type} condition with this label already exists.`, ok: false });
      return;
    }
    // FIX #10: use crypto.randomUUID when available for collision-free IDs
    const id = (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 8)
      : Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

    const cond = { id, label: label.trim(), category: category.trim() || "Custom", requires: requires.trim(), text: text.trim() };
    if (type === "entry") setEntryConditions(p => [...p, cond]);
    else                  setExitConditions( p => [...p, cond]);

    setLabel(""); setCategory(""); setRequires(""); setText("");
    setMsg({ text: `✓ ${type.charAt(0).toUpperCase() + type.slice(1)} condition "${cond.label}" saved!`, ok: true });
    setTimeout(() => setMsg({ text: "", ok: true }), 3500);
  };

  return (
    <div>
      <span style={S.label}>Add New Condition</span>
      <div style={{ display: "flex", gap: 24, marginBottom: 18 }}>
        {["entry", "exit"].map(t => (
          <label key={t} style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 12, fontWeight: 700, color: type === t ? (t === "entry" ? "#00ff9d" : "#ff4d6d") : "#4a5568" }}>
            <input type="radio" name="ctype" value={t} checked={type === t} onChange={() => setType(t)} style={S.radio} />
            {t.toUpperCase()}
          </label>
        ))}
      </div>

      <div style={{ marginBottom: 12 }}>
        <span style={{ ...S.label, marginBottom: 5 }}>Short Label *</span>
        <input style={S.input} value={label} onChange={e => { setLabel(e.target.value); setMsg({ text: "", ok: true }); }} placeholder="e.g. MACD Crossover Confirmation" />
      </div>
      <div style={{ ...S.grid2, marginBottom: 12 }}>
        <div>
          <span style={{ ...S.label, marginBottom: 5 }}>Category</span>
          <input style={S.input} value={category} onChange={e => setCategory(e.target.value)} placeholder="e.g. Volume, Structure, Composite" />
        </div>
        <div>
          <span style={{ ...S.label, marginBottom: 5 }}>Required Inputs</span>
          <input style={S.input} value={requires} onChange={e => setRequires(e.target.value)} placeholder="e.g. Close, MACD, Signal_Line" />
        </div>
      </div>
      <div style={{ marginBottom: 16 }}>
        <span style={{ ...S.label, marginBottom: 5 }}>Full Condition Text *</span>
        <textarea style={{ ...S.textarea, height: 190 }} value={text} onChange={e => setText(e.target.value)}
          placeholder="Write the full detailed condition — include definition, logic, steps, and an example…" />
      </div>

      <button style={{ ...S.btn(), opacity: canSave ? 1 : 0.4, cursor: canSave ? "pointer" : "not-allowed" }}
        onClick={save} disabled={!canSave}>
        ＋ Save Condition
      </button>

      {msg.text && (
        <div style={msg.ok ? S.successMsg : { ...S.warnBox, marginTop: 10 }}>{msg.text}</div>
      )}

      <div style={{ ...S.card, marginTop: 16, fontSize: 11, color: "#3a4555", lineHeight: 1.8 }}>
        💾 Conditions are saved in-session and appear immediately in the <strong style={{ color: "#5a7060" }}>Build</strong> and <strong style={{ color: "#5a7060" }}>Library</strong> tabs.
      </div>
    </div>
  );
}

// ─── TAB 4 — BASE PROMPT ─────────────────────────────────────────────────────

// FIX #5: useEffect syncs local state if basePrompt is reset externally
// FIX #12: unsaved-changes warning via onDirtyChange callback + confirm dialog on reset
function TabPrompt({ basePrompt, setBasePrompt, onDirtyChange }) {
  const [edited, setEdited] = useState(basePrompt);
  const [msg,    setMsg]    = useState("");
  const isDirty = edited !== basePrompt;

  useEffect(() => { setEdited(basePrompt); }, [basePrompt]);
  useEffect(() => { onDirtyChange(isDirty); }, [isDirty, onDirtyChange]);

  const save = () => {
    setBasePrompt(edited);
    setMsg("✓ Prompt saved!");
    setTimeout(() => setMsg(""), 2500);
  };

  const reset = () => {
    if (isDirty && !window.confirm("Discard unsaved changes and reset to the default prompt?")) return;
    setEdited(BASE_PROMPT);
    setBasePrompt(BASE_PROMPT);
    setMsg("↺ Reset to default.");
    setTimeout(() => setMsg(""), 2500);
  };

  return (
    <div>
      <span style={S.label}>Base Prompt Template</span>
      <div style={S.tipBox}>
        📌 Keep these 4 placeholders intact — they are replaced automatically when you build:<br />
        <code style={{ color: "#00ff9d" }}>{"{{CSV_PROFILE}}"}</code> — auto-filled from CSV Profile tab<br />
        <code style={{ color: "#00ff9d" }}>{"{{TRADE_DIRECTION}}"}</code> · <code style={{ color: "#00ff9d" }}>{"{{ENTRY_CONDITIONS}}"}</code> · <code style={{ color: "#00ff9d" }}>{"{{EXIT_CONDITIONS}}"}</code>
      </div>
      {isDirty && (
        <div style={{ ...S.warnBox, marginBottom: 12 }}>
          ● Unsaved changes — click <strong>Save Prompt</strong> to apply, or switch tabs to discard.
        </div>
      )}
      <textarea style={{ ...S.textarea, height: 480 }} value={edited} onChange={e => setEdited(e.target.value)} />
      <div style={{ display: "flex", gap: 10, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button style={S.btn()} onClick={save}>💾 Save Prompt</button>
        <button style={S.btn("secondary")} onClick={reset}>↺ Reset to Default</button>
        {msg && <span style={{ fontSize: 11, color: "#00ff9d" }}>{msg}</span>}
      </div>
    </div>
  );
}

// ─── ROOT APP ─────────────────────────────────────────────────────────────────

export default function App() {
  // FIX #1: only used hooks imported (useState, useEffect, useCallback)
  // All hooks declared unconditionally at the top — no conditional hook calls
  const [unlocked,        setUnlocked]       = useState(false);
  const [activeTab,       setActiveTab]      = useState(0);
  const [direction,       setDirection]      = useState("");
  const [selectedEntry,   setSelectedEntry]  = useState([]);
  const [selectedExit,    setSelectedExit]   = useState([]);
  const [entryConditions, setEntryConditions]= useState(ALL_ENTRY);
  const [exitConditions,  setExitConditions] = useState(ALL_EXIT);
  const [basePrompt,      setBasePrompt]     = useState(BASE_PROMPT);
  const [promptDirty,     setPromptDirty]    = useState(false);
  const [csvProfile,      setCsvProfile]     = useState({
    rows: 3104,
    fixedCols: ["Date","Time","open","high","low","close","volume"],
    indicatorCols: ["SMA_20","SMA_50","BUY_20_50"],
    name: "Default (SMA_20/50)",
  });

  const onPromptDirtyChange = useCallback((d) => setPromptDirty(d), []);

  // FIX #12: warn before leaving Base Prompt tab with unsaved changes
  const handleTabChange = (i) => {
    if (activeTab === 4 && promptDirty && i !== 4) {
      if (!window.confirm("You have unsaved changes in the Base Prompt tab. Leave without saving?")) return;
    }
    setActiveTab(i);
  };

  // Password gate renders before the main app — hooks are all already declared above
  if (!unlocked) return <PasswordGate onUnlock={() => setUnlocked(true)} />;

  const TABS = [
    "📂 CSV Profile",
    "⚡ Build Prompt",
    "📚 Library",
    "＋ Add Condition",
    `📄 Base Prompt${promptDirty ? " ●" : ""}`,
  ];

  return (
    <>
      <style>{globalCss}</style>
      <div style={S.app}>
        <div style={S.header}>
          <span style={S.logo}>StrategyBuilder</span>
          <span style={S.badge}>PRO</span>
          <span style={S.sub}>One Day · SMA Crossover · {entryConditions.length} Entry · {exitConditions.length} Exit</span>
        </div>

        <div style={S.tabs}>
          {TABS.map((label, i) => (
            <button key={i} style={S.tab(activeTab === i)} onClick={() => handleTabChange(i)}>
              {label}
            </button>
          ))}
        </div>

        <div style={S.main}>
          {activeTab === 0 && <TabCSV csvProfile={csvProfile} setCsvProfile={setCsvProfile} />}
          {activeTab === 1 && (
            <TabBuild
              direction={direction}           setDirection={setDirection}
              selectedEntry={selectedEntry}   setSelectedEntry={setSelectedEntry}
              selectedExit={selectedExit}     setSelectedExit={setSelectedExit}
              entryConditions={entryConditions} exitConditions={exitConditions}
              basePrompt={basePrompt}         csvProfile={csvProfile}
            />
          )}
          {activeTab === 2 && (
            <TabLibrary
              entryConditions={entryConditions}   exitConditions={exitConditions}
              setEntryConditions={setEntryConditions} setExitConditions={setExitConditions}
              setSelectedEntry={setSelectedEntry}     setSelectedExit={setSelectedExit}
            />
          )}
          {activeTab === 3 && (
            <TabAdd
              entryConditions={entryConditions}   exitConditions={exitConditions}
              setEntryConditions={setEntryConditions} setExitConditions={setExitConditions}
            />
          )}
          {activeTab === 4 && (
            <TabPrompt
              basePrompt={basePrompt}   setBasePrompt={setBasePrompt}
              onDirtyChange={onPromptDirtyChange}
            />
          )}
        </div>
      </div>
    </>
  );
}
