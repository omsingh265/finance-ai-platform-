# FRAUD-GUIDE: Invoice Fraud Indicators

Document ID: FRAUD-GUIDE. Owner: Internal Controls. Describes indicators used by the automated risk scoring.

## 1. Risk scoring overview
Each invoice receives a risk score from 0 to 100, the sum of the points of all fired indicators, capped at 100. Below 30 is LOW risk, 30 to 59 is MEDIUM, 60 and above is HIGH. HIGH risk invoices need manual investigation before approval.

## 2. Duplicate invoices (high, 40 points)
The same invoice number from the same vendor booked more than once is the most common payment fraud and error. It is scored at 40 points (DUPLICATE_INVOICE).

## 3. Amount outliers (medium 25, high 35 points)
An invoice total above three times the average of the vendor's previous invoices (with at least two previous invoices) is an outlier and scores 25 points. Above five times the average it scores 35 points (AMOUNT_OUTLIER).

## 4. Round amounts (low, 10 points)
Totals of 5,000 or more that are an exact multiple of 1,000 are typical of fabricated invoices and score 10 points (ROUND_AMOUNT).

## 5. Unknown vendor (medium, 20 points)
A vendor that is not in the vendor master, matched by id or by name, scores 20 points (UNKNOWN_VENDOR). Onboard the vendor before paying.

## 6. Vendor not active (high, 35 points)
An invoice from a SUSPENDED or INACTIVE vendor scores 35 points (VENDOR_NOT_ACTIVE).

## 7. Date anomalies (medium, 20 points)
A due date earlier than the issue date is impossible in a legitimate invoice and scores 20 points (DUE_BEFORE_ISSUE).

## 8. ERP cross-check
The ERP vendor record is checked as a second source. A vendor blocked in the ERP scores 25 points (ERP_VENDOR_BLOCKED, high); a vendor missing from the ERP scores 10 points (ERP_VENDOR_NOT_FOUND, low).

## 9. Response to high risk
For a HIGH risk invoice: do not approve, contact the vendor through a known channel, check the audit trail for the vendor and notify the finance team.
