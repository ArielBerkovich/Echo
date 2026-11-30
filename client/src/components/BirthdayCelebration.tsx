import { PartyPopperIcon } from "lucide-react";
import { createPortal } from "react-dom";
import Modal from "./Modal.js";
import { useAuthUrl } from "../lib/useAuthUrl.js";
import { useI18n } from "../lib/i18n.js";
import cake from "../assets/birthday-cake.webp";
import "./BirthdayCelebration.css";

const confettiColors = ["#ff80c4", "#ffd76d", "#b599ff", "#79f2dd", "#ff9179"];
const englishOrdinalRules = new Intl.PluralRules("en", { type: "ordinal" });
const englishOrdinalSuffixes = { one: "st", two: "nd", few: "rd", other: "th", zero: "th", many: "th" };
const confetti = Array.from({ length: 104 }, (_, index) => {
  const central = index < 48;
  const fromLeft = index % 2 === 0;
  const angle = index * 2.39996;
  const distance = 21 + (index % 11) * 3;
  const travelX = central ? Math.cos(angle) * distance : (fromLeft ? 1 : -1) * (12 + (index % 13) * 4.5);
  const travelY = central ? Math.sin(angle) * distance - 16 : -26 - (index % 9) * 5;

  return {
    "--origin-x": central ? "50%" : fromLeft ? "7%" : "93%",
    "--origin-y": central ? "40%" : "76%",
    "--x": `${travelX}vw`,
    "--y": `${travelY}vh`,
    "--spin": `${(fromLeft ? 1 : -1) * (170 + index * 9)}deg`,
    "--delay": `${(central ? 180 : 620) + (index % 12) * 31}ms`,
    "--color": confettiColors[index % confettiColors.length],
  };
});

export default function BirthdayCelebration({ kind, name, workspaceName, workspaceLogoUrl, age, onClose }: {
  kind: "birthday" | "anniversary"; name: string; workspaceName: string; workspaceLogoUrl: string | null; age: number | null; onClose: () => void;
}) {
  const { t, language } = useI18n();
  const anniversary = kind === "anniversary";
  const workspaceLogoSrc = useAuthUrl(workspaceLogoUrl);
  const ageText = new Intl.NumberFormat(language).format(age ?? 0);
  const defaultWorkspace = workspaceName.toLowerCase() === "echo";
  const suffix = /v$/i.test(workspaceName) ? "ersery" : "versery";
  const greetingValues = { name, age: ageText, anniversary: defaultWorkspace ? "anniversery" : `${workspaceName}${suffix}` };
  const greetingTemplate = anniversary ? t("organizationAnniversaryGreeting")
    : age == null ? t("birthdayGreeting") : t("birthdayGreetingWithAge");
  const greeting = greetingTemplate.replace(/\{(name|age|anniversary)\}/g,
    (_, key: keyof typeof greetingValues) => {
      if (key === "age" && language === "en" && age != null) {
        return ageText + englishOrdinalSuffixes[englishOrdinalRules.select(age)];
      }
      return greetingValues[key];
    });
  const anniversaryWish = defaultWorkspace
    ? t(age === 1 ? "organizationAnniversaryFirstDefaultWish" : "organizationAnniversaryDefaultWish")
    : t(age === 1 ? "organizationAnniversaryFirstWish" : "organizationAnniversaryWish");
  const wish = anniversary
    ? anniversaryWish.replace("{years}", ageText).replace("{workspace}", () => workspaceName)
    : t("birthdayWish");

  return (
    <Modal
      title={greeting}
      className="birthday-card"
      backdropClassName="birthday-backdrop"
      testId={anniversary ? "organization-anniversary-celebration" : "birthday-celebration"}
      showHeader={false}
      showClose={false}
      onClose={onClose}
    >
      {createPortal(
        <div className="birthday-confetti" aria-hidden="true">
          {confetti.map((style, index) => <i key={index} style={style as React.CSSProperties} />)}
        </div>,
        document.body,
      )}
      <div className="birthday-illustration" aria-hidden="true">
        <div className="birthday-orbit" />
        <div className="birthday-sparkles">
          <i /><i /><i /><i /><i /><i />
        </div>
        <div className="birthday-cake">
          {anniversary
            ? <div className="anniversary-mark">
                {workspaceLogoSrc
                  ? <img src={workspaceLogoSrc} alt="" />
                  : <PartyPopperIcon size={64} strokeWidth={1.5} />}
              </div>
            : <img src={cake} alt="" width="540" height="540" />}
        </div>
      </div>
      <p className="birthday-greeting" aria-hidden="true" dir="auto">{greeting}</p>
      <p className="birthday-wish">{wish}</p>
      <button type="button" className="birthday-continue" onClick={onClose}>{t("birthdayContinue")}</button>
    </Modal>
  );
}
