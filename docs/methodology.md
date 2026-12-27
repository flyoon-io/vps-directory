# How to read the Flyoon catalog · 数据口径

Each sync uses `resources/read` to read `flyoon://catalog-index` from Flyoon’s
[public Remote MCP endpoint](https://flyoon.io/mcp). See the
[MCP Setup Guide](https://flyoon.io/en/docs/mcp).

Flyoon collects and verifies the underlying information. This repository publishes
a snapshot of those results. The snapshot date comes from `generated_at` in UTC.
Individual records can have earlier `updated_at` times.

## Plans and availability · 套餐与库存

Flyoon checks prices and availability directly on providers’ official storefronts.
A listed plan can remain active in the catalog while orders are unavailable.

| Stock state | Evidence at the last check |
| --- | --- |
| Confirmed in stock · 确认有货 | The storefront explicitly showed the plan was available to order. |
| Unverified · 库存未核实 | The storefront gave no conclusive availability signal. |
| Sold out · 已售罄 | The storefront explicitly reported that the plan was out of stock. |

Only confirmed availability contributes to `in_stock_count`. Subtracting it from
`plan_count` combines unverified and sold-out plans. The index does not split
that remainder. Check the live storefront before ordering.

The headline plan total sums `active_plan_count` across providers. Adding
`child_plan_count` would count child brands again. A plan can appear in more
than one region or line. The README ranks regions by tracked plans and shows
the first 15. The [regions CSV](../data/regions.csv) includes every region.

## Monthly price · 折算月价

For each provider, network line, or region, `min_monthly_usd` is the lowest
monthly equivalent among matching plans and variants with confirmed or
unverified availability. Flyoon includes sold-out plans only when every match
is sold out. A $36 annual plan contributes $3.00 per month even when the
provider collects $36 up front.

A parent brand’s minimum includes plans from its direct child brands.
For example, a parent with `active_plan_count` of 0 and `child_plan_count`
of 39 can show $5.00 if that is the cheapest eligible child plan’s monthly
equivalent.

The JSON keeps `min_monthly_usd_cents` in cents. CSV and Markdown display
positive whole-cent values in USD to two decimal places. A blank CSV field
or a dash (—) means no usable price was reported.

## Verified purchases · 已购核验

Flyoon verifies billing receipts in two ways.

1. **Privacy relay alias (`*@flyoon.io`)**. When a vendor sends a billing email
   to a buyer’s Flyoon alias, Flyoon automatically checks the
   [DKIM](https://www.rfc-editor.org/rfc/rfc6376.html) signature and
   [SPF](https://www.rfc-editor.org/rfc/rfc7208.html) alignment at delivery.
2. **Original `.eml` upload**. Existing buyers can upload the original billing
   receipt as an `.eml` file. The server verifies its DKIM signature against
   the vendor’s official billing domain.

Both workflows verify receipts **entirely in memory** and clear the raw
receipt immediately after verification. Flyoon never writes raw receipts to
disk or a database. It stores only a keyed `HMAC-SHA256` invoice fingerprint
to prevent duplicate claims.

Flyoon keeps verified purchase reviews separate from unverified submissions.
Only verified reviews contribute to `verified_review_count` and
`verified_rating_avg`. An aggregate rating is displayed once there are at least
**3 verified reviews**. Verification supports the purchase claim. Opinions
remain the reviewer’s own. This directory contains no receipts or reviewer details.

## Parent brands and ownership · 子母品牌与运营方变更

`parent_vendor_slug` and `parent_vendor_name` identify the recorded parent
brand. Flyoon checks ownership history against public evidence such as corporate
filings, acquisition announcements and operator notices. For example,
[Akamai’s acquisition announcement](https://www.akamai.com/newsroom/press-release/akamai-completes-acquisition-of-linode)
documents the transfer of Linode.

`ownership_changed` in JSON (`ownership_changed_5y` in CSV) flags a documented
change of owner or operator within the five years preceding the snapshot.
A brand can have a parent without a recent change. The lineage table includes
brands with a recorded parent, a recent change, or both. A negative flag means
no qualifying change is recorded.

## Incidents · 近一年事件

Flyoon follows provider status pages such as [Vultr’s](https://status.vultr.com/).
`recent_incident_count` in JSON (`recent_incident_count_1y` in CSV) counts
recorded incidents over the rolling year ending at the snapshot.
Follow a [provider profile](https://flyoon.io/vendors)
to its timeline and linked incident reports for scope, dates and resolution.

Providers differ in what they publish. A zero means no incidents were recorded
in that window. Counts alone cannot establish uptime or outage duration.
