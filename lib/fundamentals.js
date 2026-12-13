// Financial statements from Yahoo's fundamentals time series, as one table
// per call: the period end dates once, newest first, and each line once, with
// one value per period. Yahoo's own answer is read directly, because the
// library's rows drop two things an analyst needs: the currency, and every
// value Yahoo reported as 0, which it cannot tell from a missing one.
import { shareClassHint } from "./errors.js";

const words = (text) => text.trim().split(/\s+/);

// Every line yahoo-finance2 4.0.6 asks Yahoo for, per statement, in Yahoo's
// spelling and order (the library's lib/timeseries.js, which its package does
// not export). test/fundamentals.test.js checks this copy against it.
export const YAHOO_LINES = {
  "financials": words(`
    TotalRevenue OperatingRevenue CostOfRevenue GrossProfit SellingGeneralAndAdministration
    SellingAndMarketingExpense GeneralAndAdministrativeExpense OtherGandA ResearchAndDevelopment
    DepreciationAmortizationDepletionIncomeStatement DepletionIncomeStatement
    DepreciationAndAmortizationInIncomeStatement Amortization AmortizationOfIntangiblesIncomeStatement
    DepreciationIncomeStatement OtherOperatingExpenses OperatingExpense OperatingIncome
    InterestExpenseNonOperating InterestIncomeNonOperating TotalOtherFinanceCost
    NetNonOperatingInterestIncomeExpense WriteOff SpecialIncomeCharges GainOnSaleOfPPE GainOnSaleOfBusiness
    GainOnSaleOfSecurity OtherSpecialCharges OtherIncomeExpense OtherNonOperatingIncomeExpenses TotalExpenses
    PretaxIncome TaxProvision NetIncomeContinuousOperations NetIncomeIncludingNoncontrollingInterests
    MinorityInterests NetIncomeFromTaxLossCarryforward NetIncomeExtraordinary NetIncomeDiscontinuousOperations
    PreferredStockDividends OtherunderPreferredStockDividend NetIncomeCommonStockholders NetIncome
    BasicAverageShares DilutedAverageShares DividendPerShare ReportedNormalizedBasicEPS
    ContinuingAndDiscontinuedBasicEPS BasicEPSOtherGainsLosses TaxLossCarryforwardBasicEPS NormalizedBasicEPS
    BasicEPS BasicAccountingChange BasicExtraordinary BasicDiscontinuousOperations BasicContinuousOperations
    ReportedNormalizedDilutedEPS ContinuingAndDiscontinuedDilutedEPS TaxLossCarryforwardDilutedEPS
    AverageDilutionEarnings NormalizedDilutedEPS DilutedEPS DilutedAccountingChange DilutedExtraordinary
    DilutedContinuousOperations DilutedDiscontinuousOperations DilutedNIAvailtoComStockholders
    DilutedEPSOtherGainsLosses TotalOperatingIncomeAsReported NetIncomeFromContinuingAndDiscontinuedOperation
    NormalizedIncome NetInterestIncome EBIT EBITDA ReconciledCostOfRevenue ReconciledDepreciation
    NetIncomeFromContinuingOperationNetMinorityInterest TotalUnusualItemsExcludingGoodwill TotalUnusualItems
    NormalizedEBITDA TaxRateForCalcs TaxEffectOfUnusualItems RentExpenseSupplemental
    EarningsFromEquityInterestNetOfTax ImpairmentOfCapitalAssets RestructuringAndMergernAcquisition
    SecuritiesAmortization EarningsFromEquityInterest OtherTaxes ProvisionForDoubtfulAccounts
    InsuranceAndClaims RentAndLandingFees SalariesAndWages ExciseTaxes InterestExpense InterestIncome
    TotalMoneyMarketInvestments InterestIncomeAfterProvisionForLoanLoss OtherThanPreferredStockDividend
    LossonExtinguishmentofDebt IncomefromAssociatesandOtherParticipatingInterests NonInterestExpense
    OtherNonInterestExpense ProfessionalExpenseAndContractServicesExpense OccupancyAndEquipment Equipment
    NetOccupancyExpense CreditLossesProvision NonInterestIncome OtherNonInterestIncome GainLossonSaleofAssets
    GainonSaleofInvestmentProperty GainonSaleofLoans ForeignExchangeTradingGains TradingGainLoss
    InvestmentBankingProfit DividendIncome FeesAndCommissions FeesandCommissionExpense FeesandCommissionIncome
    OtherCustomerServices CreditCard SecuritiesActivities TrustFeesbyCommissions
    ServiceChargeOnDepositorAccounts TotalPremiumsEarned OtherInterestExpense
    InterestExpenseForFederalFundsSoldAndSecuritiesPurchaseUnderAgreementsToResell
    InterestExpenseForLongTermDebtAndCapitalSecurities InterestExpenseForShortTermDebt
    InterestExpenseForDeposit OtherInterestIncome
    InterestIncomeFromFederalFundsSoldAndSecuritiesPurchaseUnderAgreementsToResell InterestIncomeFromDeposits
    InterestIncomeFromSecurities InterestIncomeFromLoansAndLease InterestIncomeFromLeases
    InterestIncomeFromLoans DepreciationDepreciationIncomeStatement OperationAndMaintenance OtherCostofRevenue
    ExplorationDevelopmentAndMineralPropertyLeaseExpenses
  `),
  "balance-sheet": words(`
    NetDebt TreasurySharesNumber PreferredSharesNumber OrdinarySharesNumber ShareIssued TotalDebt
    TangibleBookValue InvestedCapital WorkingCapital NetTangibleAssets CapitalLeaseObligations
    CommonStockEquity PreferredStockEquity TotalCapitalization TotalEquityGrossMinorityInterest
    MinorityInterest StockholdersEquity OtherEquityInterest GainsLossesNotAffectingRetainedEarnings
    OtherEquityAdjustments FixedAssetsRevaluationReserve ForeignCurrencyTranslationAdjustments
    MinimumPensionLiabilities UnrealizedGainLoss TreasuryStock RetainedEarnings AdditionalPaidInCapital
    CapitalStock OtherCapitalStock CommonStock PreferredStock TotalPartnershipCapital
    GeneralPartnershipCapital LimitedPartnershipCapital TotalLiabilitiesNetMinorityInterest
    TotalNonCurrentLiabilitiesNetMinorityInterest OtherNonCurrentLiabilities LiabilitiesHeldforSaleNonCurrent
    RestrictedCommonStock PreferredSecuritiesOutsideStockEquity DerivativeProductLiabilities EmployeeBenefits
    NonCurrentPensionAndOtherPostretirementBenefitPlans NonCurrentAccruedExpenses
    DuetoRelatedPartiesNonCurrent TradeandOtherPayablesNonCurrent NonCurrentDeferredLiabilities
    NonCurrentDeferredRevenue NonCurrentDeferredTaxesLiabilities LongTermDebtAndCapitalLeaseObligation
    LongTermCapitalLeaseObligation LongTermDebt LongTermProvisions CurrentLiabilities OtherCurrentLiabilities
    CurrentDeferredLiabilities CurrentDeferredRevenue CurrentDeferredTaxesLiabilities
    CurrentDebtAndCapitalLeaseObligation CurrentCapitalLeaseObligation CurrentDebt OtherCurrentBorrowings
    LineOfCredit CommercialPaper CurrentNotesPayable PensionandOtherPostRetirementBenefitPlansCurrent
    CurrentProvisions PayablesAndAccruedExpenses CurrentAccruedExpenses InterestPayable Payables OtherPayable
    DuetoRelatedPartiesCurrent DividendsPayable TotalTaxPayable IncomeTaxPayable AccountsPayable TotalAssets
    TotalNonCurrentAssets OtherNonCurrentAssets DefinedPensionBenefit NonCurrentPrepaidAssets
    NonCurrentDeferredAssets NonCurrentDeferredTaxesAssets DuefromRelatedPartiesNonCurrent
    NonCurrentNoteReceivables NonCurrentAccountsReceivable FinancialAssets InvestmentsAndAdvances
    OtherInvestments InvestmentinFinancialAssets HeldToMaturitySecurities AvailableForSaleSecurities
    FinancialAssetsDesignatedasFairValueThroughProfitorLossTotal TradingSecurities LongTermEquityInvestment
    InvestmentsinJointVenturesatCost InvestmentsInOtherVenturesUnderEquityMethod InvestmentsinAssociatesatCost
    InvestmentsinSubsidiariesatCost InvestmentProperties GoodwillAndOtherIntangibleAssets
    OtherIntangibleAssets Goodwill NetPPE AccumulatedDepreciation GrossPPE Leases ConstructionInProgress
    OtherProperties MachineryFurnitureEquipment BuildingsAndImprovements LandAndImprovements Properties
    CurrentAssets OtherCurrentAssets HedgingAssetsCurrent AssetsHeldForSaleCurrent CurrentDeferredAssets
    CurrentDeferredTaxesAssets RestrictedCash PrepaidAssets Inventory InventoriesAdjustmentsAllowances
    OtherInventories FinishedGoods WorkInProcess RawMaterials Receivables ReceivablesAdjustmentsAllowances
    OtherReceivables DuefromRelatedPartiesCurrent TaxesReceivable AccruedInterestReceivable NotesReceivable
    LoansReceivable AccountsReceivable AllowanceForDoubtfulAccountsReceivable GrossAccountsReceivable
    CashCashEquivalentsAndShortTermInvestments OtherShortTermInvestments CashAndCashEquivalents
    CashEquivalents CashFinancial OtherLiabilities LiabilitiesOfDiscontinuedOperations SubordinatedLiabilities
    AdvanceFromFederalHomeLoanBanks TradingLiabilities DuetoRelatedParties SecuritiesLoaned
    FederalFundsPurchasedAndSecuritiesSoldUnderAgreementToRepurchase
    FinancialInstrumentsSoldUnderAgreementsToRepurchase FederalFundsPurchased TotalDeposits
    NonInterestBearingDeposits InterestBearingDepositsLiabilities CustomerAccounts DepositsbyBank OtherAssets
    AssetsHeldForSale DeferredAssets DeferredTaxAssets DueFromRelatedParties AllowanceForNotesReceivable
    GrossNotesReceivable NetLoan UnearnedIncome AllowanceForLoansAndLeaseLosses GrossLoan OtherLoanAssets
    MortgageLoan ConsumerLoan CommercialLoan LoansHeldForSale DerivativeAssets SecuritiesAndInvestments
    BankOwnedLifeInsurance OtherRealEstateOwned ForeclosedAssets CustomerAcceptances FederalHomeLoanBankStock
    SecurityBorrowed CashCashEquivalentsAndFederalFundsSold MoneyMarketInvestments
    FederalFundsSoldAndSecuritiesPurchaseUnderAgreementsToResell SecurityAgreeToBeResell FederalFundsSold
    RestrictedCashAndInvestments RestrictedInvestments RestrictedCashAndCashEquivalents
    InterestBearingDepositsAssets CashAndDueFromBanks BankIndebtedness MineralProperties
  `),
  "cash-flow": words(`
    FreeCashFlow ForeignSales DomesticSales AdjustedGeographySegmentData RepurchaseOfCapitalStock
    RepaymentOfDebt IssuanceOfDebt IssuanceOfCapitalStock CapitalExpenditure InterestPaidSupplementalData
    IncomeTaxPaidSupplementalData EndCashPosition OtherCashAdjustmentOutsideChangeinCash BeginningCashPosition
    EffectOfExchangeRateChanges ChangesInCash OtherCashAdjustmentInsideChangeinCash
    CashFlowFromDiscontinuedOperation FinancingCashFlow CashFromDiscontinuedFinancingActivities
    CashFlowFromContinuingFinancingActivities NetOtherFinancingCharges InterestPaidCFF
    ProceedsFromStockOptionExercised CashDividendsPaid PreferredStockDividendPaid CommonStockDividendPaid
    NetPreferredStockIssuance PreferredStockPayments PreferredStockIssuance NetCommonStockIssuance
    CommonStockPayments CommonStockIssuance NetIssuancePaymentsOfDebt NetShortTermDebtIssuance
    ShortTermDebtPayments ShortTermDebtIssuance NetLongTermDebtIssuance LongTermDebtPayments
    LongTermDebtIssuance InvestingCashFlow CashFromDiscontinuedInvestingActivities
    CashFlowFromContinuingInvestingActivities NetOtherInvestingChanges InterestReceivedCFI
    DividendsReceivedCFI NetInvestmentPurchaseAndSale SaleOfInvestment PurchaseOfInvestment
    NetInvestmentPropertiesPurchaseAndSale SaleOfInvestmentProperties PurchaseOfInvestmentProperties
    NetBusinessPurchaseAndSale SaleOfBusiness PurchaseOfBusiness NetIntangiblesPurchaseAndSale
    SaleOfIntangibles PurchaseOfIntangibles NetPPEPurchaseAndSale SaleOfPPE PurchaseOfPPE
    CapitalExpenditureReported OperatingCashFlow CashFromDiscontinuedOperatingActivities
    CashFlowFromContinuingOperatingActivities TaxesRefundPaid InterestReceivedCFO InterestPaidCFO
    DividendReceivedCFO DividendPaidCFO ChangeInWorkingCapital ChangeInOtherWorkingCapital
    ChangeInOtherCurrentLiabilities ChangeInOtherCurrentAssets ChangeInPayablesAndAccruedExpense
    ChangeInAccruedExpense ChangeInInterestPayable ChangeInPayable ChangeInDividendPayable
    ChangeInAccountPayable ChangeInTaxPayable ChangeInIncomeTaxPayable ChangeInPrepaidAssets ChangeInInventory
    ChangeInReceivables ChangesInAccountReceivables OtherNonCashItems
    ExcessTaxBenefitFromStockBasedCompensation StockBasedCompensation UnrealizedGainLossOnInvestmentSecurities
    ProvisionandWriteOffofAssets AssetImpairmentCharge AmortizationOfSecurities DeferredTax DeferredIncomeTax
    Depletion DepreciationAndAmortization AmortizationCashFlow AmortizationOfIntangibles Depreciation
    OperatingGainsLosses PensionAndEmployeeBenefitExpense EarningsLossesFromEquityInvestments
    GainLossOnInvestmentSecurities NetForeignCurrencyExchangeGainLoss GainLossOnSaleOfPPE
    GainLossOnSaleOfBusiness NetIncomeFromContinuingOperations CashFlowsfromusedinOperatingActivitiesDirect
    TaxesRefundPaidDirect InterestReceivedDirect InterestPaidDirect DividendsReceivedDirect
    DividendsPaidDirect ClassesofCashPayments OtherCashPaymentsfromOperatingActivities
    PaymentsonBehalfofEmployees PaymentstoSuppliersforGoodsandServices
    ClassesofCashReceiptsfromOperatingActivities OtherCashReceiptsfromOperatingActivities
    ReceiptsfromGovernmentGrants ReceiptsfromCustomers IncreaseDecreaseInDeposit
    ChangeInFederalFundsAndSecuritiesSoldForRepurchase NetProceedsPaymentForLoan PaymentForLoans
    ProceedsFromLoans ProceedsPaymentInInterestBearingDepositsInBank IncreaseinInterestBearingDepositsinBank
    DecreaseinInterestBearingDepositsinBank
    ProceedsPaymentFederalFundsSoldAndSecuritiesPurchasedUnderAgreementToResell ChangeInLoans
    ChangeInDeferredCharges ProvisionForLoanLeaseAndOtherLosses AmortizationOfFinancingCostsAndDiscounts
    DepreciationAmortizationDepletion RealizedGainLossOnSaleOfLoansAndLease AllTaxesPaid
    InterestandCommissionPaid CashPaymentsforLoans CashPaymentsforDepositsbyBanksandCustomers
    CashReceiptsfromFeesandCommissions CashReceiptsfromSecuritiesRelatedActivities CashReceiptsfromLoans
    CashReceiptsfromDepositsbyBanksandCustomers CashReceiptsfromTaxRefunds AmortizationAmortizationCashFlow
  `),
};

export const STATEMENTS = Object.keys(YAHOO_LINES);
export const DEFAULT_MAX_PERIODS = 8;
export const MAX_PERIODS = 40;

// The library's names, which this tool uses too: TotalRevenue becomes
// totalRevenue, and an all-capitals name such as EBIT stays as it is.
export const fieldName = (key) => (key === key.toUpperCase() ? key : key[0].toLowerCase() + key.slice(1));

const STATEMENT_OF = new Map();
const BY_LOWER = new Map();
for (const [statement, keys] of Object.entries(YAHOO_LINES)) {
  for (const key of keys) {
    STATEMENT_OF.set(fieldName(key), statement);
    BY_LOWER.set(key.toLowerCase(), fieldName(key));
  }
}
const ORDER = new Map([...STATEMENT_OF.keys()].map((field, i) => [field, i]));

// The lines asked about most, per statement, in reading order. Lines Yahoo
// has no value for are listed in noValues rather than shown as empty rows.
export const DEFAULT_LINES = {
  financials: [
    "totalRevenue",
    "operatingRevenue",
    "costOfRevenue",
    "grossProfit",
    "researchAndDevelopment",
    "sellingGeneralAndAdministration",
    "operatingExpense",
    "operatingIncome",
    "netInterestIncome",
    "pretaxIncome",
    "taxProvision",
    "netIncome",
    "netIncomeCommonStockholders",
    "EBIT",
    "EBITDA",
    "basicEPS",
    "dilutedEPS",
    "dilutedAverageShares",
  ],
  "balance-sheet": [
    "totalAssets",
    "currentAssets",
    "cashAndCashEquivalents",
    "cashCashEquivalentsAndShortTermInvestments",
    "inventory",
    "totalLiabilitiesNetMinorityInterest",
    "currentLiabilities",
    "totalDebt",
    "longTermDebt",
    "netDebt",
    "stockholdersEquity",
    "workingCapital",
    "ordinarySharesNumber",
  ],
  "cash-flow": [
    "operatingCashFlow",
    "capitalExpenditure",
    "freeCashFlow",
    "depreciationAndAmortization",
    "stockBasedCompensation",
    "investingCashFlow",
    "financingCashFlow",
    "cashDividendsPaid",
    "repurchaseOfCapitalStock",
    "endCashPosition",
  ],
};

// Headline lines Yahoo's series carried no values for, for any of the
// companies tried on 2026-12-13 (AAPL, JPM, 7203.T, RIVN), in any period
// type. When they are missing the note points to quoteSummary's earnings
// module, which has revenue and EPS history.
const HEADLINE_LINES = ["totalRevenue", "basicEPS", "dilutedEPS", "basicAverageShares", "dilutedAverageShares", "dividendPerShare"];

// Common shorthands, so a guess like "capex" is answered with real names.
const ALIASES = {
  revenue: ["totalRevenue", "operatingRevenue"],
  revenues: ["totalRevenue", "operatingRevenue"],
  sales: ["totalRevenue", "operatingRevenue"],
  eps: ["dilutedEPS", "basicEPS"],
  capex: ["capitalExpenditure"],
  fcf: ["freeCashFlow"],
  ocf: ["operatingCashFlow"],
  cfo: ["operatingCashFlow"],
  cogs: ["costOfRevenue"],
  sga: ["sellingGeneralAndAdministration"],
  rd: ["researchAndDevelopment"],
  rnd: ["researchAndDevelopment"],
  da: ["depreciationAndAmortization"],
  debt: ["totalDebt", "longTermDebt"],
  cash: ["cashAndCashEquivalents", "cashCashEquivalentsAndShortTermInvestments"],
  equity: ["stockholdersEquity", "commonStockEquity"],
  shares: ["ordinarySharesNumber", "dilutedAverageShares"],
  dividends: ["cashDividendsPaid", "dividendPerShare"],
  buybacks: ["repurchaseOfCapitalStock"],
  // Margins are not lines at Yahoo; these are what they are worked out from.
  grossmargin: ["grossProfit", "operatingRevenue"],
  operatingmargin: ["operatingIncome", "operatingRevenue"],
  netmargin: ["netIncome", "operatingRevenue"],
  profitmargin: ["netIncome", "operatingRevenue"],
};

// Edit distance from `a` to the closest stretch of `b` (0 when b contains a).
function distanceWithin(a, b) {
  let previous = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return Math.min(...previous);
}

// Up to three real names close to `name`: shorthands first, then names with
// a stretch at most a typo or two from it, shortest first.
export function closeFields(name) {
  const wanted = String(name).toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!wanted) return [];
  const allowed = wanted.length < 4 ? 0 : Math.max(1, Math.floor(wanted.length / 4));
  const scored = [];
  for (const [lower, field] of BY_LOWER) {
    const d = distanceWithin(wanted, lower);
    if (d <= allowed) scored.push([field, d]);
  }
  scored.sort((a, b) => a[1] - b[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]));
  return [...new Set([...(ALIASES[wanted] ?? []), ...scored.map(([field]) => field)])].slice(0, 3);
}

// One name as given -> the tool's name for it, or undefined. Case does not
// matter, and Yahoo's own prefixed form (annualTotalRevenue) is accepted.
function canonical(name) {
  const lower = String(name).trim().toLowerCase();
  return BY_LOWER.get(lower) ?? BY_LOWER.get(lower.replace(/^(annual|quarterly|trailing)/, ""));
}

const describeStatement = { financials: "the income statement", "balance-sheet": "the balance sheet", "cash-flow": "the cash flow statement" };

// Checks `fields` before Yahoo is asked, and picks the statement when none
// was given: the one that holds every field, or "all". Throws, with close
// matches, on a name Yahoo does not have.
export function resolveRequest({ statement, fields }) {
  if (fields === undefined || fields === "all") return { statement: statement ?? "all", fields };
  const unknown = [];
  const resolved = [];
  for (const name of fields) {
    const field = canonical(name);
    if (!field) unknown.push(name);
    else if (!resolved.includes(field)) resolved.push(field);
  }
  if (unknown.length) {
    const parts = unknown.map((name) => {
      const close = closeFields(name);
      return `${JSON.stringify(name)}${close.length ? ` (did you mean ${close.join(", ")}?)` : ""}`;
    });
    throw new Error(
      `No such line: ${parts.join("; ")}. Use Yahoo's line names, e.g. "operatingRevenue" or "freeCashFlow"; ` +
        "every result lists the other lines it has in otherFields.",
    );
  }
  const statements = [...new Set(resolved.map((field) => STATEMENT_OF.get(field)))];
  if (statement && statement !== "all") {
    const elsewhere = resolved.filter((field) => STATEMENT_OF.get(field) !== statement);
    if (elsewhere.length) {
      const where = elsewhere.map((field) => `${field} is in ${describeStatement[STATEMENT_OF.get(field)]}`).join(", ");
      throw new Error(`${where}, not in "${statement}". Use statement "all", or leave statement out to have it picked from fields.`);
    }
  }
  return { statement: statement ?? (statements.length === 1 ? statements[0] : "all"), fields: resolved };
}

// Units of the lines that are not amounts of money.
function unitOf(field, currency) {
  if (/^(basic|diluted)AverageShares$|SharesNumber$|^shareIssued$/.test(field)) return "shares";
  if (
    /EPS/.test(field) ||
    field === "dividendPerShare" ||
    /^(basic|diluted)(AccountingChange|Extraordinary|DiscontinuousOperations|ContinuousOperations)$/.test(field)
  ) {
    return `${currency ?? "currency"} per share`;
  }
  if (field === "taxRateForCalcs") return "fraction";
  return undefined;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (seconds) => (Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString().slice(0, 10) : undefined);

// Yahoo's answer -> { lines: Map(field -> Map(date -> value)), currency:
// Map(field -> Map(date -> code)) }. Every reported number is kept, 0
// included; a period with no number stays absent. Undefined when the answer
// is not a time series at all.
export function seriesFromYahoo(body) {
  const results = body?.timeseries?.result;
  if (!Array.isArray(results)) return undefined;
  const lines = new Map();
  const currency = new Map();
  for (const result of results) {
    const type = result?.meta?.type?.[0];
    const points = typeof type === "string" ? result[type] : undefined;
    const key = typeof type === "string" ? type.replace(/^(annual|quarterly|trailing)/, "") : "";
    if (!key || !Array.isArray(points)) continue;
    const field = fieldName(key);
    points.forEach((point, i) => {
      const value = point?.reportedValue?.raw;
      if (typeof value !== "number" || !Number.isFinite(value)) return;
      const date = DAY.test(point.asOfDate ?? "") ? point.asOfDate : dayOf(result.timestamp?.[i]);
      if (!date) return;
      if (!lines.has(field)) lines.set(field, new Map());
      lines.get(field).set(date, value);
      if (typeof point.currencyCode === "string" && point.currencyCode) {
        if (!currency.has(field)) currency.set(field, new Map());
        currency.get(field).set(date, point.currencyCode);
      }
    });
  }
  return { lines, currency };
}

// The library's rows -> the same shape, for when Yahoo's own answer was not
// seen. These rows carry no currency, and the library left out every 0.
export function seriesFromRows(rows) {
  const lines = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const date =
      row?.date instanceof Date
        ? row.date.toISOString().slice(0, 10)
        : typeof row?.date === "number"
          ? dayOf(row.date)
          : DAY.test(String(row?.date ?? "").slice(0, 10))
            ? String(row.date).slice(0, 10)
            : undefined;
    if (!date) continue;
    for (const [field, value] of Object.entries(row)) {
      if (["TYPE", "date", "periodType"].includes(field) || typeof value !== "number" || !Number.isFinite(value)) continue;
      if (!lines.has(field)) lines.set(field, new Map());
      lines.get(field).set(date, value);
    }
  }
  return { lines, currency: new Map(), withoutCurrency: true };
}

const byStatementOrder = (a, b) => (ORDER.get(a) ?? Infinity) - (ORDER.get(b) ?? Infinity) || a.localeCompare(b);
const list = (names) => names.join(", ");

// The table. `fields` is undefined (key lines), "all", or names already
// checked by resolveRequest. `period1Given` says whether the caller chose the
// start date, so the empty note only suggests an earlier one when it helps.
export function shapeFundamentals(series, { symbol, statement, type, fields, maxPeriods = DEFAULT_MAX_PERIODS, period1Given = false } = {}) {
  const lines = series?.lines ?? new Map();
  const has = (field) => (lines.get(field)?.size ?? 0) > 0;
  const available = [...lines.keys()].filter(has).sort(byStatementOrder);
  const head = { symbol, statement, type };
  const trailingBalanceSheet =
    type === "trailing" ? "Balance sheets are a position on one date, so Yahoo has no trailing balance sheet: use type \"quarterly\" for the latest." : undefined;

  if (!available.length) {
    const note =
      statement === "balance-sheet" && trailingBalanceSheet
        ? trailingBalanceSheet
        : [
            `Yahoo has no statement figures for this symbol${period1Given ? " and period" : ""}. Funds, ETFs and indexes have none.`,
            `If the symbol may be wrong, check it with search${period1Given ? ", or use an earlier period1 or leave it out" : ""}.`,
            shareClassHint(symbol),
          ]
            .filter(Boolean)
            .join(" ");
    return { ...head, periods: [], lines: {}, note };
  }

  let wanted;
  if (fields === "all") wanted = available;
  else if (Array.isArray(fields)) wanted = fields;
  else {
    const statements = statement === "all" ? STATEMENTS : [statement];
    wanted = statements
      .filter((s) => !(type === "trailing" && s === "balance-sheet" && statement === "all"))
      .flatMap((s) => DEFAULT_LINES[s] ?? []);
  }
  const shown = wanted.filter(has);
  const noValues = wanted.filter((field) => !has(field));

  const allPeriods = [...new Set(shown.flatMap((field) => [...lines.get(field).keys()]))].sort().reverse();
  const periods = allPeriods.slice(0, maxPeriods);
  const out = { ...head };

  // One currency for the whole table when Yahoo gave one; otherwise one per
  // period, and a note. Values are never converted.
  const codes = periods.map(
    (date) => new Set(shown.map((field) => series.currency?.get(field)?.get(date)).filter(Boolean)),
  );
  const every = new Set(codes.flatMap((set) => [...set]));
  if (every.size === 1) out.currency = [...every][0];
  else if (every.size > 1) out.currencies = codes.map((set) => [...set].join("/") || null);

  out.periods = periods;
  out.lines = Object.fromEntries(shown.map((field) => [field, periods.map((date) => lines.get(field).get(date) ?? null)]));
  const units = Object.fromEntries(
    shown.map((field) => [field, unitOf(field, out.currency)]).filter(([, unit]) => unit !== undefined),
  );
  if (Object.keys(units).length) out.units = units;
  if (noValues.length) out.noValues = noValues;
  // Every other line by name, unless the caller named the lines: then only
  // how many there are, since the list costs more than the table.
  const other = available.filter((field) => !shown.includes(field));
  const named = Array.isArray(fields);
  if (other.length && !named) out.otherFields = other;

  const notes = [];
  if (!shown.length) notes.push("None of the lines asked for has a value here.");
  if (named && other.length) {
    notes.push(`Yahoo has ${other.length} other lines here; leave fields out for the key lines and the names of the rest.`);
  } else if (!shown.length) {
    notes.push("otherFields lists the lines that have one.");
  }
  if (allPeriods.length > periods.length) {
    notes.push(
      `Showing the newest ${periods.length} of ${allPeriods.length} periods.` +
        (maxPeriods < MAX_PERIODS ? ` Raise maxPeriods (up to ${MAX_PERIODS}) for more.` : ""),
    );
  }
  const headline = noValues.filter((field) => HEADLINE_LINES.includes(field));
  if (headline.length) {
    notes.push(
      `Yahoo sent no ${list(headline)} here. For revenue and EPS history, call quoteSummary with modules ["earnings"]: ` +
        "4 years and 4 quarters of revenue and earnings, and EPS for the last 4 quarters.",
    );
  }
  if (trailingBalanceSheet && noValues.some((field) => STATEMENT_OF.get(field) === "balance-sheet")) notes.push(trailingBalanceSheet);
  if (out.currencies) notes.push("Yahoo gave these periods in different currencies (currencies has one per period); values are not converted.");
  if (series?.withoutCurrency) notes.push("Yahoo's currency was not available this time, and a value Yahoo reported as 0 shows as null.");
  if (notes.length) out.note = notes.join(" ");
  return out;
}

// Calls the library and keeps a copy of Yahoo's answer on the way past, by
// handing it a fetch for this one call (a documented module option) that
// wraps the one the client would use: the fetch it was created with, which
// the library keeps in its internal _opts, or else the global fetch, as the
// library does itself. The library's result check is skipped: it rejects
// every trailing answer, whose periods Yahoo marks "TTM", and the rows are
// read from Yahoo's answer anyway. Yahoo's errors are still raised by the
// library as before.
export async function fetchFundamentals(client, symbol, query) {
  const base = typeof client?._opts?.fetch === "function" ? client._opts.fetch : globalThis.fetch;
  let body;
  const fetch = async (input, init) => {
    const response = await base(input, init);
    try {
      body = JSON.parse(await response.clone().text());
    } catch {
      body = undefined;
    }
    return response;
  };
  const rows = await client.fundamentalsTimeSeries(symbol, query, { validateResult: false, fetch });
  return seriesFromYahoo(body) ?? seriesFromRows(rows);
}
