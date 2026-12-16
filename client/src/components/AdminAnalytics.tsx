import { useEffect, useMemo, useState } from "react";
import { ActivityIcon } from "lucide-react";
import { api } from "../api.js";
import { useI18n } from "../lib/i18n.js";

export default function AdminAnalytics() {
  const { language, t, translateError } = useI18n();
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    setError("");
    api.adminAnalytics(days).then((value) => !cancelled && setData(value))
      .catch((err) => !cancelled && setError(translateError(err.message)));
    return () => { cancelled = true; };
  }, [days, translateError]);
  const max = useMemo(() => Math.max(1, ...(data?.daily || []).map((item) => item.messages)), [data]);
  const fmt = (value) => new Intl.NumberFormat(language).format(value || 0);
  const comparison = data?.summary.previousPeriodMessages
    ? `${Math.round((data.summary.periodMessages - data.summary.previousPeriodMessages) / data.summary.previousPeriodMessages * 100)}%`
    : data?.summary.periodMessages ? t("analyticsNewActivity") : "0%";

  return <div className="admin-analytics" data-testid="admin-analytics">
    <header className="admin-analytics-header"><div><h2>{t("analyticsTitle")}</h2><p>{t("analyticsDescription")}</p></div>
      <label>{t("analyticsPeriod")}<select className="settings-input" value={days} onChange={(event) => setDays(Number(event.target.value))}>{[7, 30, 90].map((n) => <option key={n} value={n}>{t("analyticsDays").replace("{days}", String(n))}</option>)}</select></label>
    </header>
    {error && <p role="alert" className="admin-analytics-error">{error}</p>}
    {!data && !error && <p role="status">{t("loadingAnalytics")}</p>}
    {data && <>
      <div className="admin-analytics-cards">
        {[["analyticsAllTimeMessages", data.summary.allTimeMessages], ["analyticsPeriodMessages", data.summary.periodMessages], ["analyticsActiveUsers", data.summary.activeUsers], ["analyticsActiveChannels", data.summary.activeChannels], ["analyticsNewUsers", data.summary.newUsers], ["analyticsNewChannels", data.summary.newChannels]].map(([key, value]) => <article className="admin-analytics-card" key={key}><span>{key === "analyticsPeriodMessages" ? t(key).replace("{days}", String(days)) : t(key)}</span><strong>{fmt(value)}</strong>{key === "analyticsPeriodMessages" && <small>{comparison} {t("analyticsVsPreviousPeriod")}</small>}</article>)}
      </div>
      <section className="admin-analytics-panel"><h3>{t("analyticsActivity")}</h3><p>{t("analyticsActivityHint")}</p><div className="admin-analytics-chart" role="img" aria-label={t("analyticsActivityChart")}>
        {data.daily.map((item) => <span key={item.date} className="admin-analytics-bar-slot" aria-label={`${item.date}: ${fmt(item.messages)}`}><span className="admin-analytics-bar" style={{ height: `${item.messages ? Math.max(4, item.messages / max * 100) : 0}%` }} /></span>)}
      </div><div className="admin-analytics-axis"><span>{data.daily[0]?.date}</span><span>{data.daily[data.daily.length - 1]?.date}</span></div></section>
      <section className="admin-analytics-panel"><h3>{t("analyticsTopChannels")}</h3><p>{t("analyticsTopChannelsHint")}</p><ol className="admin-analytics-list">{data.topChannels.map((channel) => <li key={channel.id}><span>#{channel.name}<small>{t(channel.type === "private" ? "privateChannel" : "publicChannel")} · {fmt(channel.members)} {t("analyticsMembers")}</small></span><strong>{fmt(channel.messages)} {t("analyticsMessages")}</strong></li>)}</ol></section>
      <section className="admin-analytics-panel"><div className="admin-analytics-health-title"><div><h3>{t("analyticsSystemHealth")}</h3><p>{t("analyticsHealthHint")}</p></div><ActivityIcon size={18} /></div><div className="admin-analytics-health-grid">
        {[["analyticsDatabase", t(data.health.database === "connected" ? "analyticsConnected" : "analyticsDisconnected")], ["analyticsUptime", `${Math.floor(data.health.uptimeSeconds / 86400)}d ${Math.floor(data.health.uptimeSeconds / 3600) % 24}h`], ["analyticsConnections", fmt(data.health.activeConnections)], ["analyticsServerErrors", fmt(data.health.http5xxSinceStart)], ["analyticsRealtimeErrors", fmt(data.health.socketErrorsSinceStart)]].map(([label, value]) => <div key={label}><span>{t(label)}</span><strong>{value}</strong></div>)}
      </div></section>
      <footer className="admin-analytics-footnote">{t("analyticsPrivacyNote")}</footer>
    </>}
  </div>;
}
