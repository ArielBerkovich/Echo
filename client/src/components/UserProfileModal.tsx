import HonorsNameMarker from "./HonorsNameMarker.js";
import Avatar from "./Avatar.js";
import Modal from "./Modal.js";
import { StarIcon, ContactRoundIcon, ChevronRightIcon, CakeSliceIcon, BriefcaseBusinessIcon, AwardIcon } from "lucide-react";
import { useI18n } from "../lib/i18n.js";
import { useEffect, useState } from "react";
import { api } from "../api.js";
import BirthdayStatus from "./BirthdayStatus.js";
import { ageOnLocalDate } from "../lib/isBirthdayToday.js";

const MEDAL_COLORS = [
  ["Gold", "#b78b43"], ["Burgundy", "#974858"], ["Navy", "#345b91"],
  ["Teal", "#287f76"], ["Violet", "#795a97"],
];

const MEDAL_STRUCTURES = [["round", "Classic round"], ["oval", "Oval"], ["shield", "Shield"], ["star", "Star"], ["rosette", "Rosette"], ["compass", "Compass"], ["hexagon", "Hexagon"], ["diamond", "Diamond"], ["octagon", "Octagon"], ["sunburst", "Sunburst"], ["triangle", "Triangle"], ["square", "Square"], ["plaque", "Plaque"]];
const PREVIEW_EMBLEMS = {
  laurel: `<path d="M56 100c-12-9-16-24-5-37m5 37c12-9 16-24 5-37M48 89l-9-4m13-4-10-5m8-7-8-5m24 25 9-4m-13-4 10-5m-8-7 8-5"/>`,
  team: `<circle cx="56" cy="74" r="5"/><circle cx="45" cy="81" r="4"/><circle cx="67" cy="81" r="4"/><path d="M47 99v-4a9 9 0 0 1 18 0v4zm-9 0v-3a7 7 0 0 1 6-7m28 10v-3a7 7 0 0 0-6-7"/>`,
  building: `<path d="M39 99V75l17-12 17 12v24zm7-1V81h20v17M49 76h2m10 0h2m-14 12h3m8 0h3"/>`,
  flag: `<path d="M43 101V63m1 2h25l-6 9 6 9H44"/>`,
  heart: `<path d="M56 101 39 85c-12-12 5-28 17-13 12-15 29 1 17 13z"/>`,
  anchor: `<circle cx="56" cy="66" r="5"/><path d="M56 71v27m-9-28h18m-31 9c2 13 11 21 22 21s20-8 22-21l-10 7m-24-7-10-7"/>`,
  ship: `<path d="m37 87 9-19h20l9 19zm-4 4h46l-7 10H42zm23-24V58m0 0 11 8H56"/>`,
  wave: `<path d="M36 75c7-8 14-8 21 0s14 8 21 0M36 87c7-8 14-8 21 0s14 8 21 0M36 99c7-8 14-8 21 0s14 8 21 0"/>`,
  compass: `<circle cx="56" cy="82" r="21"/><path d="m64 73-5 14-12 6 5-14zm-8-20v5m0 48v5m-27-29h5m44 0h5"/>`,
  code: `<path d="m49 72-12 12 12 12m14-24 12 12-12 12m-5-29-5 34"/>`,
  nodes: `<circle cx="43" cy="73" r="5"/><circle cx="68" cy="73" r="5"/><circle cx="56" cy="96" r="5"/><path d="m47 77 6 14m11-14-6 14m-10-18h14"/>`,
  terminal: `<rect x="37" y="67" width="38" height="32" rx="4"/><path d="m45 77 6 5-6 5m11 1h10"/>`,
  gear: `<circle cx="56" cy="84" r="8"/><path d="M56 62v7m0 30v7m22-22h-7m-30 0h-7m37-15-5 5m-21 21-5 5m31 0-5-5m-21-21-5-5"/>`,
  bulb: `<path d="M46 82a10 10 0 1 1 20 0c0 6-5 8-5 14h-10c0-6-5-8-5-14zm5 19h10m-8 5h6m-3-49v-5m-17 12-4-4m34 4 4-4"/>`,
  bridge: `<path d="M37 99h38M42 96V80m28 16V80M36 80c7 10 33 10 40 0M44 80V70h24v10M56 70V60"/>`,
  spark: `<path d="m56 62 5 16 16 6-16 5-5 16-5-16-16-5 16-6zm18 29 2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>`,
};
function previewShape(structure, radius) {
  if (structure === "round") return `<circle cx="56" cy="87" r="${radius}"/>`;
  if (structure === "oval") return `<ellipse cx="56" cy="87" rx="${radius * .78}" ry="${radius}"/>`;
  if (structure === "shield") return `<path d="M56 ${87-radius} ${56+radius*.84} ${87-radius*.66} ${56+radius*.7} ${87+radius*.2} 56 ${87+radius} ${56-radius*.7} ${87+radius*.2} ${56-radius*.84} ${87-radius*.66}Z"/>`;
  if (structure === "diamond") return `<path d="M56 ${87-radius} ${56+radius*.8} 87 56 ${87+radius} ${56-radius*.8} 87Z"/>`;
  if (structure === "plaque") return `<path d="M${56-radius*.5} ${87-radius}h${radius}l${radius*.5} ${radius*.5}v${radius}l-${radius*.5} ${radius*.5}h-${radius}l-${radius*.5} -${radius*.5}v-${radius}z"/>`;
  const points = ({ hexagon: 6, octagon: 8, triangle: 3, square: 4, star: 10, compass: 16, sunburst: 32, rosette: 24 }[structure] || 24);
  const inner = structure === "star" ? radius * .58 : structure === "compass" ? radius * .68 : structure === "sunburst" ? radius * .92 : structure === "rosette" ? radius * .88 : radius;
  const path = Array.from({ length: points }, (_, i) => { const r = points > 8 && i % 2 ? inner : radius; const angle = -Math.PI / 2 + i * Math.PI * 2 / points; return `${i ? "L" : "M"}${(56 + Math.cos(angle) * r).toFixed(2)} ${(87 + Math.sin(angle) * r).toFixed(2)}`; }).join(" ");
  return `<path d="${path}Z"/>`;
}
function medalPreviewSvg(color, structure, emblem, imageData, emblems, emblemSize) {
  const icon = imageData
    ? `<defs><clipPath id="portrait"><circle cx="56" cy="87" r="13"/></clipPath></defs><image href="${imageData}" x="43" y="74" width="26" height="26" preserveAspectRatio="xMidYMid slice" clip-path="url(#portrait)"/>`
    : `<g fill="none" stroke="#fff2cb" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${emblems[emblem] ? `<g transform="translate(35 66) scale(1.75)" stroke-width="1.5">${emblems[emblem]}</g>` : PREVIEW_EMBLEMS[emblem] || PREVIEW_EMBLEMS.spark}</g>`;
  // Half-width of the usable square or radius of the circular photo inset.
  const faceSpace = {
    triangle: [10, 12, 87], diamond: [11, 16, 87], star: [13, 15, 87],
    compass: [13, 17, 87], square: [13, 18, 87], shield: [15, 18, 85],
    oval: [16, 21, 87], hexagon: [15, 23, 87], octagon: [17, 24, 87],
    plaque: [18, 22, 87], rosette: [16, 23, 87], sunburst: [17, 24, 87],
  };
  const [halfWidth, photoRadius, centerY] = faceSpace[structure] ?? [19, 26, 87];
  const scale = (imageData ? photoRadius / 13 : halfWidth / (emblems[emblem] ? 21.5 : 30)) * emblemSize / 100;
  const legacyCenters = {"laurel":[57,81.5],"team":[55,84],"building":[56,81],"flag":[56,82],"anchor":[56,80.5],"ship":[56,79.5],"wave":[57,87],"compass":[56,82],"code":[56,84],"nodes":[55.5,84.5],"terminal":[56,83],"gear":[56,84],"bulb":[54,79],"bridge":[56,79.5],"spark":[58.5,84.5],"heart":[56,83.459]};
  const [sourceX, sourceY] = imageData || emblems[emblem] ? [56, 87] : (legacyCenters[emblem] ?? legacyCenters.spark);
  const fittedArtwork = `<g transform="translate(56 ${centerY}) scale(${scale}) translate(-${sourceX} -${sourceY})">${icon}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 142"><defs><linearGradient id="ribbon" x2="1" y2=".2"><stop stop-color="#362524"/><stop offset=".45" stop-color="${color}"/><stop offset=".6" stop-color="#fff0cb"/><stop offset="1" stop-color="${color}"/></linearGradient><linearGradient id="metal" x2=".8" y2="1"><stop stop-color="#fff6d6"/><stop offset=".35" stop-color="#e7c778"/><stop offset=".7" stop-color="#98703a"/><stop offset="1" stop-color="#f5df9e"/></linearGradient><radialGradient id="enamel" cx=".3" cy=".2"><stop stop-color="#fff8e5"/><stop offset=".3" stop-color="${color}"/><stop offset="1" stop-color="#352b25"/></radialGradient></defs><path d="M31 3h21l4 61-12-8-12 8zM60 3h21l-1 61-12-8-12 8z" fill="url(#ribbon)"/><circle cx="56" cy="42" r="12" fill="#71552e" stroke="url(#metal)" stroke-width="4"/>${[39,34,29].map((r, i) => `<g fill="${i === 0 ? "#352719" : i === 1 ? "url(#metal)" : "url(#enamel)"}" stroke="${i === 0 ? "#d6b56f" : i === 1 ? "#fff0bf" : "#f6dfa0"}" stroke-width="${i === 2 ? 2 : 1.5}">${previewShape(structure, r)}</g>`).join("")}<clipPath id="emblem-face">${previewShape(structure, 28)}</clipPath><g clip-path="url(#emblem-face)">${fittedArtwork}</g></svg>`;
}

const PROFILE_ITEMS_PER_PAGE = 4;

function ProfilePager({ label, page, pages, onChange }) {
  if (pages < 2) return null;
  return (
    <div className="profile-pager" role="group" aria-label={label}>
      <button type="button" aria-label={`Previous ${label} page`} disabled={page === 0} onClick={() => onChange(page - 1)}>
        <ChevronRightIcon className="profile-pager-prev" size={16} aria-hidden="true" />
      </button>
      <span role="status">{page + 1} / {pages}</span>
      <button type="button" aria-label={`Next ${label} page`} disabled={page + 1 >= pages} onClick={() => onChange(page + 1)}>
        <ChevronRightIcon size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

// A small profile card shown when you click someone's name, avatar, or @mention.
// Offers a quick "Message" action that opens a DM with them.
export default function UserProfileModal({ user, currentUserId, currentUserIsAdmin, online, isStarred, onToggleStarred, onMessage, onOpenGroup, onClose }) {
  const { t, language } = useI18n();
  const [profileStats, setProfileStats] = useState<{ id: string; age: number | null; organizationTenureYears: number | null } | null>(null);
  const [groups, setGroups] = useState([]);
  const [groupPage, setGroupPage] = useState(0);
  const [medalPage, setMedalPage] = useState(0);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [honors, setHonors] = useState([]);
  const [honorsCollection, setHonorsCollection] = useState([]);
  const [honorsCeo, setHonorsCeo] = useState(null);
  const [selectedAward, setSelectedAward] = useState(null);
  const [awardOpen, setAwardOpen] = useState(false);
  const [medalId, setMedalId] = useState("");
  const [recognitionMessage, setRecognitionMessage] = useState("");
  const [awardError, setAwardError] = useState("");
  const [awardBusy, setAwardBusy] = useState(false);
  const [createMedalOpen, setCreateMedalOpen] = useState(false);
  const [customMedalName, setCustomMedalName] = useState("");
  const [customMedalDescription, setCustomMedalDescription] = useState("");
  const [emblemSize, setEmblemSize] = useState(100);
  const [medalImageLoading, setMedalImageLoading] = useState(false);
  const [customMedalImage, setCustomMedalImage] = useState("");
  const [emblems, setEmblems] = useState({});
  const [medalStructure, setMedalStructure] = useState("");
  const [medalEmblem, setMedalEmblem] = useState("outline-compass-rose");
  const [medalColor, setMedalColor] = useState("#b78b43");
  useEffect(() => {
    let cancelled = false;
    setGroups([]);
    setGroupPage(0);
    setMedalPage(0);
    setGroupsLoaded(false);
    api.listGroups().then(({ groups: items = [] }) => {
      if (!cancelled) setGroups(items.filter((group) => group.members?.some((member) => String(member.id) === String(user?.id))));
    }).catch(() => {}).finally(() => { if (!cancelled) setGroupsLoaded(true); });
    return () => { cancelled = true; };
  }, [user?.id]);
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    Promise.all([api.getHonorsAwards(userId), api.getHonors()]).then(([{ awards = [] }, { medals = [], ceoId, emblems = {} }]) => {
      if (!cancelled) { setHonors(awards); setHonorsCollection(medals); setHonorsCeo(ceoId); setEmblems(emblems); }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [userId]);
  useEffect(() => {
    function showAward(event) {
      const award = event.detail;
      if (String(award?.recipient) === String(userId) || String(award?.recipient?._id) === String(userId)) setSelectedAward(award);
    }
    function hideAward(event) {
      setHonors((items) => items.filter((award) => award._id !== event.detail?.awardId));
      setSelectedAward((award) => award?._id === event.detail?.awardId ? null : award);
    }
    window.addEventListener("echo:honors-show-detail", showAward);
    window.addEventListener("echo:honors-revoked", hideAward);
    return () => { window.removeEventListener("echo:honors-show-detail", showAward); window.removeEventListener("echo:honors-revoked", hideAward); };
  }, [userId]);
  async function submitAward() {
    setAwardBusy(true); setAwardError("");
    try {
      const { award } = await api.awardHonorsMedal(userId, { medalId, recognitionMessage });
      setHonors((items) => [award, ...items.filter((item) => item._id !== award._id)]);
      setMedalPage(0);
      setAwardOpen(false);
      setRecognitionMessage("");
    } catch (error) { setAwardError(error.message || "Could not award medal"); }
    finally { setAwardBusy(false); }
  }
  function returnToAward() {
    setAwardError("");
    setCreateMedalOpen(false);
    setAwardOpen(true);
  }

  async function createCustomMedal() {
    setAwardBusy(true); setAwardError("");
    try {
      const { medal } = await api.createHonorsMedal({ name: customMedalName, description: customMedalDescription, structure: medalStructure, emblem: medalEmblem, emblemSize, color: medalColor, imageData: customMedalImage || undefined });
      setHonorsCollection((items) => [...items, medal]); setMedalId(medal._id); setCreateMedalOpen(false);
      setCustomMedalName(""); setCustomMedalDescription(""); setCustomMedalImage("");
      setMedalStructure("");
      setEmblemSize(100);
      setAwardOpen(true);
    } catch (error) { setAwardError(error.message || "Could not create medal"); }
    finally { setAwardBusy(false); }
  }
  async function selectCustomMedalImage(file, input) {
    setAwardError("");
    if (!file) return;
    setMedalImageLoading(true);
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const canvas = document.createElement("canvas");
        const side = Math.min(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Image processing is unavailable.");
        // Crop to the same square the circular medal inset displays.
        for (const size of [256, 192, 128, 96, 64]) {
          canvas.width = canvas.height = Math.min(size, side);
          context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
          const image = canvas.toDataURL("image/webp", 0.85);
          if (image.length <= 30000) {
            setCustomMedalImage(image);
            return;
          }
        }
        throw new Error("The image could not be prepared.");
      } finally {
        bitmap.close();
      }
    } catch {
      setAwardError("Could not open this image. Choose a different image file.");
    } finally {
      input.value = "";
      setMedalImageLoading(false);
    }
  }
  async function revokeAward(award) {
    if (!window.confirm("Revoke this medal?")) return;
    try { await api.revokeHonorsAward(award._id); setHonors((items) => items.filter((item) => item._id !== award._id)); setSelectedAward(null); }
    catch (error) { setAwardError(error.message || "Could not revoke medal"); }
  }
  useEffect(() => {
    if (!userId || user.directoryOnly || (user.age !== undefined && user.organizationTenureYears !== undefined)) return;
    let cancelled = false;
    api.getUser(userId).then(({ user: profile }) => {
      if (!cancelled) setProfileStats({ id: userId, age: profile.age, organizationTenureYears: profile.organizationTenureYears });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [userId, user?.directoryOnly, user?.age, user?.organizationTenureYears]);
  if (!user) return null;
  const age = user.birthday && user.birthYear != null
    ? ageOnLocalDate(user.birthday, user.birthYear)
    : user.age !== undefined ? user.age : profileStats?.id === userId ? profileStats.age : null;
  const organizationTenureYears = user.organizationTenureYears !== undefined
    ? user.organizationTenureYears
    : profileStats?.id === userId ? profileStats.organizationTenureYears : null;
  const birthday = user.birthday && user.birthYear != null
    ? new Intl.DateTimeFormat(language, { month: "long", day: "numeric", timeZone: "UTC" })
      .format(new Date(`${user.birthYear}-${user.birthday}T00:00:00Z`))
    : null;
  const isSelf = user.id === currentUserId;
  const isDirectoryOnly = user.directoryOnly === true;
  const medalPages = Math.ceil(honors.length / PROFILE_ITEMS_PER_PAGE);
  const groupPages = Math.ceil(groups.length / PROFILE_ITEMS_PER_PAGE);
  const currentMedalPage = Math.min(medalPage, Math.max(0, medalPages - 1));
  const currentGroupPage = Math.min(groupPage, Math.max(0, groupPages - 1));
  const visibleMedals = honors.slice(currentMedalPage * PROFILE_ITEMS_PER_PAGE, (currentMedalPage + 1) * PROFILE_ITEMS_PER_PAGE);
  const visibleGroups = groups.slice(currentGroupPage * PROFILE_ITEMS_PER_PAGE, (currentGroupPage + 1) * PROFILE_ITEMS_PER_PAGE);


  return (
    <Modal
      title={`${user.displayName}'s profile`}
      className="profile-modal"
      backdropClassName="user-profile-backdrop"
      closeClassName="profile-close"
      closeTestId="profile-close"
      showHeader={false}
      testId="profile-modal"
      onClose={onClose}
    >
      <div className="profile-head">
        <Avatar name={user.displayName} src={user.avatarUrl} size={60} />
        <div className="profile-identity">
        <div className="profile-name-row">
          <div className="profile-name" dir="auto">{user.displayName}</div>
          <BirthdayStatus birthday={user.birthday} />
              <HonorsNameMarker userId={user.id} />
        </div>
        <div className="profile-handle">@{user.username}</div>
        {isDirectoryOnly ? <div className="profile-directory-source">{t("managedInRhssO")}</div> : !(["azure", "system"].includes(user.username)) && (
          <div className={`profile-presence ${online ? "online" : ""}`} data-testid="profile-presence">
            <span className="profile-dot" />
            {online ? t("online") : t("offline")}
          </div>
        )}
        </div>
      </div>
      {(birthday || organizationTenureYears != null) && <dl className="profile-facts" data-testid="profile-facts">
        {birthday && <div className="profile-fact">
          <span className="profile-fact-icon"><CakeSliceIcon size={18} aria-hidden="true" /></span>
          <div className="profile-fact-copy">
            <dt>{t("profileBirthdayLabel")}</dt>
            <dd>{birthday}</dd>
            {age != null && <span className="profile-fact-meta">{t("profileAge").replace("{age}", new Intl.NumberFormat(language).format(age))}</span>}
          </div>
        </div>}
        {organizationTenureYears != null && <div className="profile-fact">
          <span className="profile-fact-icon"><BriefcaseBusinessIcon size={18} aria-hidden="true" /></span>
          <div className="profile-fact-copy">
            <dt>{t("profileOrganizationTenureLabel")}</dt>
            <dd>{t(organizationTenureYears === 1 ? "profileOrganizationTenureValueSingle" : "profileOrganizationTenureValue").replace("{years}", new Intl.NumberFormat(language).format(organizationTenureYears))}</dd>
          </div>
        </div>}
      </dl>}
      {honors.length > 0 && <section className="honors-wall" aria-labelledby="honors-wall-title">
        <header className="profile-section-heading">
          <h3 id="honors-wall-title"><AwardIcon size={16} aria-hidden="true" /> Wall of Fame</h3>
          <ProfilePager label="medals" page={currentMedalPage} pages={medalPages} onChange={setMedalPage} />
        </header>
        <div className="honors-medal-list">{visibleMedals.map((award) => <button type="button" className="honors-medal" key={award._id} onClick={() => setSelectedAward(award)} aria-label={`View ${award.medal?.name || "honor medal"}`}>
          <img src={`data:image/svg+xml,${encodeURIComponent(award.medal?.artwork || "")}`} alt="" /><span>{award.medal?.name}</span>
        </button>)}</div>
      </section>}
      {honorsCeo === String(currentUserId) && !isSelf && !isDirectoryOnly && <button type="button" className="btn-secondary honors-award-open" onClick={() => { setAwardOpen(true); setMedalId(""); }}><AwardIcon size={16} /> Award Medal</button>}
      <section className="profile-groups" aria-labelledby="profile-groups-title">
        <header className="profile-section-heading">
          <h3 id="profile-groups-title">{t("groupsTitle")}</h3>
          <ProfilePager label="groups" page={currentGroupPage} pages={groupPages} onChange={setGroupPage} />
        </header>
        {!groupsLoaded ? <div className="profile-groups-status" role="status">{t("loadingGroups")}</div> : groups.length ? (
          <div className="profile-groups-list">
            {visibleGroups.map((group) => <button type="button" className="profile-group-link" key={group.id} onClick={() => onOpenGroup?.(group)}>
              <span className="profile-group-icon"><ContactRoundIcon size={17} aria-hidden="true" /></span>
              <span className="profile-group-name">{group.name}</span>
              <ChevronRightIcon className="profile-group-arrow" size={16} aria-hidden="true" />
            </button>)}
          </div>
        ) : <div className="profile-groups-status">{t("noGroupsForUser")}</div>}
      </section>
      {!isSelf && !isDirectoryOnly && (
        <div className="profile-actions">
          <button
            type="button"
            className={`profile-starred ${isStarred ? "active" : ""}`}
            data-testid="profile-starred"
            onClick={onToggleStarred}
            aria-label={isStarred ? t("removeFromStarred") : t("markAsStarred")}
            title={isStarred ? t("removeFromStarred") : t("markAsStarred")}
          >
            <StarIcon className="profile-star-icon" size={23} strokeWidth={1.8} fill={isStarred ? "currentColor" : "none"} />
          </button>
          <button type="button" className="btn-primary profile-message" data-testid="profile-message" onClick={() => onMessage(user)}>
            {t("message")}
          </button>
        </div>
      )}
      {selectedAward && <Modal
        title={selectedAward.medal?.name || "Medal details"}
        className="honors-dialog"
        backdropClassName="honors-designer-overlay"
        closeClassName="honors-dialog-close"
        showHeader={false}
        onClose={() => setSelectedAward(null)}
      >
        <img className="honors-detail-art" src={`data:image/svg+xml,${encodeURIComponent(selectedAward.medal?.artwork || "")}`} alt="" />
        <h2>{selectedAward.medal?.name}</h2><p>{selectedAward.medal?.description}</p>
        {selectedAward.recognitionMessage && <blockquote>{selectedAward.recognitionMessage}</blockquote>}
        <div className="honors-detail-meta">Awarded by {selectedAward.awardedBy?.displayName} · {new Intl.DateTimeFormat(language, { dateStyle: "long" }).format(new Date(selectedAward.awardedAt))}</div>
        {(currentUserIsAdmin || honorsCeo === String(currentUserId)) && <button type="button" className="btn-secondary honors-revoke" onClick={() => revokeAward(selectedAward)}>Revoke medal</button>}
      </Modal>}
      {awardOpen && <Modal
        title="Award a medal"
        className="honors-award-dialog honors-award-gallery-dialog"
        backdropClassName="honors-designer-overlay"
        closeDisabled={awardBusy}
        onClose={() => setAwardOpen(false)}
      >
        <div className="honors-catalog-layout">
        <fieldset className="honors-award-gallery">
          <legend>Choose a medal</legend>
          {honorsCollection.length ? <div className="honors-award-grid">
            {honorsCollection.map((medal) => <label className="honors-award-choice" key={medal._id}>
              <input type="radio" name="honors-medal" value={medal._id} checked={medalId === medal._id} onChange={() => setMedalId(medal._id)} />
              <span className="honors-choice-check" aria-hidden="true">✓</span>
              <img loading="lazy" src={`data:image/svg+xml,${encodeURIComponent(medal.artwork)}`} alt="" />
              <span dir="auto">{medal.name}</span>
            </label>)}
          </div> : <p>Create a custom medal to start your collection.</p>}
        </fieldset>
        <div className="honors-catalog-actions">
        <button type="button" className="honors-create-toggle" onClick={() => { setAwardOpen(false); setCreateMedalOpen(true); setAwardError(""); }}>＋ Create a custom medal</button>
        <label>Personal message (optional)<textarea placeholder="Write a personal recognition message…" value={recognitionMessage} onChange={(event) => setRecognitionMessage(event.target.value)} maxLength={1500} /></label>
        {medalId && <div className="honors-preview"><img src={`data:image/svg+xml,${encodeURIComponent(honorsCollection.find((medal) => medal._id === medalId)?.artwork || "")}`} alt="" /><div><strong>Preview</strong><p>{honorsCollection.find((medal) => medal._id === medalId)?.name}</p>{recognitionMessage.trim() && <span dir="auto">{recognitionMessage}</span>}</div></div>}
        {awardError && <p className="error">{awardError}</p>}<button type="button" className="btn-primary" disabled={awardBusy || !medalId} onClick={submitAward}>{awardBusy ? "Awarding…" : "Confirm and award"}</button>
        </div>
        </div>
      </Modal>}
      {createMedalOpen && <Modal
        title="Create a medal"
        className="honors-design-dialog"
        backdropClassName="honors-designer-overlay"
        closeDisabled={awardBusy || medalImageLoading}
        onClose={returnToAward}
      >
        <form onSubmit={(event) => { event.preventDefault(); if (!awardBusy && !medalImageLoading) void createCustomMedal(); }}>
        <div className="honors-design-layout">
          <div className="honors-design-fields">
            <label>Medal name<input value={customMedalName} onChange={(event) => setCustomMedalName(event.target.value)} required maxLength={80} placeholder="e.g. Medal of Service" /></label>
            <label>What it recognizes (optional)<textarea value={customMedalDescription} onChange={(event) => setCustomMedalDescription(event.target.value)} maxLength={300} placeholder="Describe the contribution this medal honors" /></label>
            <label>Shape<select required value={medalStructure} onChange={(event) => setMedalStructure(event.target.value)}>
              <option value="" disabled>Choose a shape</option>
              {MEDAL_STRUCTURES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            <label className="honors-size-slider">
              <span>Emblem size <output>{emblemSize}%</output></span>
              <input type="range" min={75} max={200} step={5} value={emblemSize} onChange={(event) => setEmblemSize(event.currentTarget.valueAsNumber)} />
            </label>
            <fieldset className="honors-swatches">
              <legend>Medal color</legend>
              {MEDAL_COLORS.map(([name, color]) => (
                <button key={color} type="button" aria-label={name} aria-pressed={medalColor === color} onClick={() => setMedalColor(color)}>
                  <span style={{ backgroundColor: color }} />
                </button>
              ))}
              <label className="honors-custom-color">
                <input type="color" value={medalColor} aria-label="Custom medal color" onChange={(event) => setMedalColor(event.target.value)} />
                Custom
              </label>
            </fieldset>
            <details className="honors-more-design"><summary>Add an image</summary>
              <label>Image inside the medal <input type="file" accept="image/*" disabled={medalImageLoading} onChange={(event) => void selectCustomMedalImage(event.currentTarget.files?.[0], event.currentTarget)} /></label>
              {customMedalImage && <div className="honors-image-preview"><img src={customMedalImage} alt="Selected image preview" /><span>Shown in the medal center</span><button type="button" onClick={() => setCustomMedalImage("")}>Remove</button></div>}
            </details>
          </div>
          <div className="honors-design-preview-column">
          <aside className="honors-designer-preview"><span className="honors-designer-preview-label">LIVE PREVIEW</span><img src={`data:image/svg+xml,${encodeURIComponent(medalPreviewSvg(medalColor, medalStructure || "round", medalEmblem, customMedalImage, emblems, emblemSize))}`} alt="Live preview of the custom medal" /><strong>{customMedalName || "Your medal name"}</strong>{customMedalDescription.trim() && <p dir="auto">{customMedalDescription}</p>}</aside>
            <fieldset className="honors-emblem-picker">
              <legend>Emblem</legend>
              <div className="honors-illustrations">
              {Object.entries(emblems).filter(([id]) => id.startsWith("outline-")).map(([id, artwork]) => (
                <button key={id} type="button" aria-label={id.slice("outline-".length).replaceAll("-", " ")}
                  aria-pressed={!customMedalImage && medalEmblem === id}
                  onClick={() => { setMedalEmblem(id); setCustomMedalImage(""); }}>
                  <img loading="lazy" alt="" src={`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${artwork}</svg>`)}`} />
                </button>
              ))}
              </div>
            </fieldset>
          </div>
        </div>
        {awardError && <p className="error" role="alert">{awardError}</p>}
        <div className="honors-design-actions"><button type="button" className="btn-secondary" disabled={awardBusy || medalImageLoading} onClick={returnToAward}>Back to award</button><button type="submit" className="btn-primary" disabled={awardBusy || medalImageLoading || !medalStructure || !customMedalName.trim()}>{awardBusy ? "Creating…" : "Save medal"}</button></div>
        </form>
      </Modal>}
    </Modal>
  );
}
