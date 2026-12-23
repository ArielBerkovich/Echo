import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseInteractiveContent } from "./services/interactiveMessageService.js";
import { sanitizeQuestionnaire, sanitizeQuestionnaireAnswers } from "./questionnaire.js";

const valid = {
  webhookUrl: "https://hooks.example.com/echo",
  webhookSecret: "this-is-a-long-test-secret",
  questions: [{
    id: "activity", prompt: "What should we do?", allowMultiple: true, allowCustomAnswer: true,
    options: [{ id: "lunch", label: "Lunch" }, { id: "games", label: "Games" }],
  }],
};

describe("questionnaire validation", () => {
  it("accepts a valid multi-select questionnaire and normalizes optional fields", () => {
    const result = sanitizeQuestionnaire(valid);
    assert.ok(result);
    assert.equal(result.questions[0].allowMultiple, true);
    assert.equal(result.questions[0].allowCustomAnswer, true);
    assert.deepEqual(result.submissions, []);
  });

  it("rejects empty, excessive, or non-array question lists", () => {
    for (const questions of [[], Array.from({ length: 11 }, (_, index) => ({ ...valid.questions[0], id: `q${index}` })), "invalid"]) {
      assert.equal(sanitizeQuestionnaire({ ...valid, questions }), null);
    }
  });

  it("rejects missing prompts, non-text prompts, and duplicate question IDs", () => {
    assert.equal(sanitizeQuestionnaire({ ...valid, questions: [{ ...valid.questions[0], prompt: "   " }] }), null);
    assert.equal(sanitizeQuestionnaire({ ...valid, questions: [{ ...valid.questions[0], prompt: { text: "Pick" } }] }), null);
    assert.equal(sanitizeQuestionnaire({ ...valid, questions: [valid.questions[0], valid.questions[0]] }), null);
  });

  it("rejects too few or too many options, blank labels, and duplicate option IDs", () => {
    for (const options of [[], [{ id: "one", label: "Only one" }], Array.from({ length: 9 }, (_, index) => ({ id: `o${index}`, label: `Option ${index}` })), [{ id: "a", label: "A" }, { id: "a", label: "B" }], [{ id: "a", label: "A" }, { id: "b", label: " " }]]) {
      assert.equal(sanitizeQuestionnaire({ ...valid, questions: [{ ...valid.questions[0], options }] }), null);
    }
  });

  it("rejects invalid webhook URLs and short or non-text signing secrets", () => {
    for (const value of [{ webhookUrl: "http://hooks.example.com", webhookSecret: valid.webhookSecret }, { webhookUrl: "https://hooks.example.com", webhookSecret: "short" }, { webhookUrl: valid.webhookUrl, webhookSecret: { secret: valid.webhookSecret } }]) {
      assert.equal(sanitizeQuestionnaire({ ...valid, ...value }), null);
    }
  });

  it("returns an actionable validation error for an empty questionnaire", () => {
    assert.match(parseInteractiveContent(undefined, { ...valid, questions: [] }).error || "", /1–10 valid questions/);
  });
});

describe("questionnaire answer validation", () => {
  const questionnaire = sanitizeQuestionnaire(valid)!;
  it("accepts multiple known choices and trims custom text", () => {
    assert.deepEqual(sanitizeQuestionnaireAnswers(questionnaire, [{ questionId: "activity", optionIds: ["lunch", "games"], customAnswer: " extra " }]), [{ questionId: "activity", optionIds: ["lunch", "games"], customAnswer: "extra" }]);
  });
  it("rejects missing questions, unknown or duplicate options, and empty answers", () => {
    for (const answers of [[], [{ questionId: "activity", optionIds: ["unknown"] }], [{ questionId: "activity", optionIds: ["lunch", "lunch"] }], [{ questionId: "activity", optionIds: [], customAnswer: " " }]]) {
      assert.equal(sanitizeQuestionnaireAnswers(questionnaire, answers), null);
    }
  });
  it("rejects non-array options and malformed answer objects", () => {
    assert.equal(sanitizeQuestionnaireAnswers(questionnaire, [{ questionId: "activity", optionIds: "lunch", customAnswer: "" }]), null);
    assert.equal(sanitizeQuestionnaireAnswers(questionnaire, [null]), null);
  });
});


it("enforces single choice including custom answers", () => {
  const questionnaire = sanitizeQuestionnaire({ ...valid, questions: [{ ...valid.questions[0], allowMultiple: false }] });
  assert.equal(sanitizeQuestionnaireAnswers(questionnaire, [{ questionId: "activity", optionIds: ["lunch"], customAnswer: "other" }]), null);
  assert.ok(sanitizeQuestionnaireAnswers(questionnaire, [{ questionId: "activity", customAnswer: "other" }]));
  assert.equal(sanitizeQuestionnaireAnswers(questionnaire, [{ questionId: "activity", customAnswer: "x".repeat(1001) }]), null);
  assert.equal(sanitizeQuestionnaireAnswers(questionnaire, [{ questionId: "activity", optionIds: [["lunch"]] }]), null);
});
