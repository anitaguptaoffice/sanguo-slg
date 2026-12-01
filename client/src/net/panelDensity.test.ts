import { describe, expect, it } from "vitest";
import { MAIL_INBOX_FILTER_UNREAD, mailEmptyInboxMessage } from "@/net/heroMailState";
import {
  BATTLE_REPORT_FILTER_EMPTY_TEXT,
  MAIL_LIST_ROW_UNCLAIMED_CLASS,
  MAIL_LIST_ROW_UNREAD_CLASS,
  MAIL_UNCLAIMED_BADGE_LABEL,
  bagEmptyListMessage,
  battleReportListEmptyMessage,
  formatBagListItemIdCell,
  formatBagListQuantityCell,
  formatBagStackRowLabel,
  mailListRowClassName,
  formatMailRelativeTime,
  mailRowAttachmentIconSummary,
  mailRowMetaLine,
  mailRowTitleLine,
  marchListEmptyClass,
  marchListEmptyMessage,
} from "@/net/panelDensity";
import {
  battleReportOutcomeChipClass,
  battleReportOutcomeChipLabel,
  formatBattleReportFoeSummary,
} from "@/net/militaryFormat";

describe("panelDensity", () => {
  it("mail empty copy and unread row class", () => {
    expect(mailEmptyInboxMessage(MAIL_INBOX_FILTER_UNREAD)).toContain("无未读");
    expect(mailEmptyInboxMessage(0)).toContain("空收件箱");
    expect(mailListRowClassName({ mail_id: 1, status: 0 })).toBe(MAIL_LIST_ROW_UNREAD_CLASS);
    expect(mailListRowClassName({ mail_id: 1, status: 1 })).toBe("");
    expect(
      mailListRowClassName({
        mail_id: 5,
        status: 1,
        attachments: { items: [{ item_cfg_id: 2001, quantity: 1 }] },
      }),
    ).toBe(MAIL_LIST_ROW_UNCLAIMED_CLASS);
    expect(MAIL_UNCLAIMED_BADGE_LABEL).toBe("未领取");
  });

  it("mail two-line row helpers", () => {
    const when = Date.UTC(2024, 2, 1, 12, 0, 0);
    const now = when + 5 * 60_000;
    expect(mailRowTitleLine({ mail_id: 2, title: "系统", created_at_ms: when })).toBe("系统");
    expect(formatMailRelativeTime(when, now)).toBe("5 分钟前");
    expect(
      mailRowAttachmentIconSummary({
        mail_id: 3,
        status: 0,
        attachments: { items: [{ item_cfg_id: 2001, quantity: 1 }] },
      }),
    ).toContain("📎");
    expect(
      mailRowMetaLine(
        {
          mail_id: 3,
          status: 0,
          attachments: { items: [{ item_cfg_id: 2001, quantity: 1 }] },
          created_at_ms: when,
        },
        now,
      ),
    ).toContain("5 分钟前");
    expect(mailRowMetaLine({ mail_id: 4, status: 1, created_at_ms: when }, now)).toContain("已读");
  });

  it("bag empty and aligned cells", () => {
    expect(bagEmptyListMessage()).toContain("商城");
    expect(bagEmptyListMessage()).toContain("日常");
    expect(formatBagListItemIdCell(2001)).toMatch(/2001/);
    expect(formatBagListQuantityCell(3)).toBe("   3");
    const row = formatBagStackRowLabel({ item_cfg_id: 2001, quantity: 12 });
    expect(row.name).toContain("谷袋");
    expect(row.qtyCell.trim()).toBe("12");
  });

  it("march list empty copy", () => {
    expect(marchListEmptyMessage()).toContain("暂无行军");
    expect(marchListEmptyClass()).toBe("march-list-empty");
  });

  it("battle empty and filter copy", () => {
    expect(battleReportListEmptyMessage()).toContain("暂无战报");
    expect(BATTLE_REPORT_FILTER_EMPTY_TEXT).toBe("无匹配战报");
    expect(formatBattleReportFoeSummary({ defender_player_id: 9, location_x: 1, location_y: 2 })).toContain(
      "领主交战 · 坐标(1,2)",
    );
    expect(battleReportOutcomeChipClass(1)).toBe("outcome-attacker-win");
    expect(battleReportOutcomeChipLabel(2)).toBe("守胜");
  });
});
