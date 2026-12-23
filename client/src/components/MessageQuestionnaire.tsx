import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, LoaderCircle, Plus } from "lucide-react";
import { api } from "../api.js";

function emptyAnswer() {
  return { optionIds: [], customAnswer: "" };
}

function emptyAnswers(questions) {
  return Object.fromEntries(questions.map(question => [question.id, emptyAnswer()]));
}

function hasAnswer(answer) {
  return !!(answer?.optionIds.length || answer?.customAnswer.trim());
}

function answerSummary(question, answer = emptyAnswer()) {
  const selected = question.options.filter((option) => answer.optionIds.includes(option.id)).map((option) => option.label);
  if (answer.customAnswer.trim()) selected.push(`Other: ${answer.customAnswer.trim()}`);
  return selected.join(", ") || "No answer";
}

export default function MessageQuestionnaire({ channelId, messageId, questionnaire, currentUserId, canInteract, onQuestionnaireChange }) {
  const [viewingSubmission, setViewingSubmission] = useState(false);
  const [step, setStep] = useState<number | null>(null);
  const [answers, setAnswers] = useState(() => emptyAnswers(questionnaire.questions || []));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [customAnswerOpen, setCustomAnswerOpen] = useState(false);
  const wizardRef = useRef(null);
  const instanceId = useId();
  const questions = questionnaire.questions || [];
  const submission = (questionnaire.submissions || []).find(item => item.userId === currentUserId);
  const totalSteps = questions.length;
  const open = step !== null;
  const isReview = step === totalSteps;
  const question = open ? questions[step] : undefined;
  const answer = question ? answers[question.id] || emptyAnswer() : null;

  useEffect(() => {
    if (!open || !wizardRef.current) return;
    const timer = window.setTimeout(() => {
      const scrollContainer = wizardRef.current?.closest(".messages");
      if (!scrollContainer || !wizardRef.current) return;
      const wizardTop = wizardRef.current.getBoundingClientRect().top;
      const containerTop = scrollContainer.getBoundingClientRect().top;
      if (wizardTop < containerTop + 8) scrollContainer.scrollTop += wizardTop - containerTop - 8;
    }, 80);
    return () => window.clearTimeout(timer);
  }, [open]);

  function updateAnswer(questionId, update) {
    setAnswers((previous) => ({ ...previous, [questionId]: { ...(previous[questionId] || emptyAnswer()), ...update } }));
  }

  function chooseOption(optionId) {
    if (question.allowMultiple) {
      const next = answer.optionIds.includes(optionId)
        ? answer.optionIds.filter((id) => id !== optionId)
        : [...answer.optionIds, optionId];
      updateAnswer(question.id, { optionIds: next });
    } else {
      updateAnswer(question.id, { optionIds: [optionId], customAnswer: "" });
    }
    setError("");
  }

  function nextStep() {
    if (question && !hasAnswer(answer)) {
      setError("Choose an option or write your own answer to continue.");
      return;
    }
    navigate(Math.min(totalSteps, step + 1));
  }

  function navigate(index) {
    setCustomAnswerOpen(false);
    setError("");
    setStep(index);
  }

  function openWizard() {
    setAnswers(emptyAnswers(questions));
    navigate(0);
  }

  function changeCustomAnswer(value) {
    updateAnswer(question.id, {
      customAnswer: value,
      ...(!question.allowMultiple && value ? { optionIds: [] } : {}),
    });
    setError("");
  }

  async function submit() {
    const missing = questions.findIndex(item => !hasAnswer(answers[item.id]));
    if (missing !== -1) {
      navigate(missing);
      setError("Answer this question before submitting.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const payload = questions.map((item) => ({ questionId: item.id, optionIds: answers[item.id]?.optionIds || [], customAnswer: answers[item.id]?.customAnswer || "" }));
      const result = await api.submitQuestionnaire(channelId, messageId, payload);
      if (result.questionnaire) onQuestionnaireChange(result.questionnaire);
      setStep(null);
    } catch (submitError) {
      setError(submitError.message || "Could not submit your answers.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="message-questionnaire" data-testid={`questionnaire-${messageId}`}>
      {(!open || submission) && <div className="message-questionnaire-heading">
        <strong>{totalSteps} {totalSteps === 1 ? "question" : "questions"}</strong>
        <span>{(questionnaire.submissions || []).length} submitted</span>
      </div>}
      {submission ? (
        <>
          <button type="button" className="message-questionnaire-open"
            aria-expanded={viewingSubmission}
            aria-controls={`submitted-answers-${instanceId}`}
            onClick={() => setViewingSubmission(value => !value)}>
            <Check size={15} aria-hidden="true" />
            {viewingSubmission ? "Hide your answers" : "View your answers"}
          </button>
          <dl id={`submitted-answers-${instanceId}`} hidden={!viewingSubmission} className="questionnaire-receipt">
            {questions.map(item => {
              const saved = submission.answers.find(response => response.questionId === item.id);
              return (
                <div key={item.id}>
                  <dt>{item.prompt}</dt>
                  <dd>{saved ? answerSummary(item, saved) : "No answer"}</dd>
                </div>
              );
            })}
          </dl>
        </>
      ) : !open && (
          <button type="button" className="message-questionnaire-open" disabled={!canInteract} onClick={openWizard}>
          Answer questions <ChevronRight size={16} aria-hidden="true" />
        </button>
      )}
      {open && !submission && (
          <section ref={wizardRef} className="questionnaire-dialog questionnaire-inline" aria-labelledby={`questionnaire-title-${instanceId}`}>
            <div className="questionnaire-tabs" role="tablist" aria-label="Question navigation">
              {[...questions.map(item => item.prompt), "Review answers"].map((label, index) => (
                <button key={index} type="button" role="tab" disabled={submitting}
                  id={`tab-${instanceId}-${index}`} aria-controls={`panel-${instanceId}`}
                  aria-label={index === totalSteps ? label : `Question ${index + 1}: ${label}`}
                  aria-selected={index === step} tabIndex={index === step ? 0 : -1}
                  onClick={() => navigate(index)}
                  onKeyDown={event => {
                    const destinations = { ArrowRight: (index + 1) % (totalSteps + 1), ArrowLeft: (index + totalSteps) % (totalSteps + 1), Home: 0, End: totalSteps };
                    if (!(event.key in destinations)) return;
                    event.preventDefault();
                    const next = destinations[event.key];
                    event.currentTarget.parentElement.children[next].focus();
                    navigate(next);
                  }}>
                  {index === totalSteps ? "Review" : `Q${index + 1}`}
                </button>
              ))}
            </div>
            <header className="questionnaire-dialog-header">
              <div>
                <h2 id={`questionnaire-title-${instanceId}`}>{isReview ? "Review your answers" : question.prompt}</h2>
              </div>
              <button type="button" className="questionnaire-dismiss" disabled={submitting} onClick={() => setStep(null)}>Cancel</button>
            </header>
            <div className="questionnaire-dialog-content" role="tabpanel" id={`panel-${instanceId}`} aria-labelledby={`tab-${instanceId}-${step}`}>
              {isReview ? (
                <div className="questionnaire-review">
                  {questions.map((item, index) => (
                    <div className="questionnaire-review-answer" key={item.id}>
                      <button
                        className="questionnaire-edit"
                        type="button"
                        disabled={submitting}
                        aria-label={`Edit answer to ${item.prompt}`}
                        onClick={() => navigate(index)}
                      >
                        Edit
                      </button>
                      <strong>{item.prompt}</strong>
                      <p>{answerSummary(item, answers[item.id])}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  {question.description && <p className="questionnaire-description">{question.description}</p>}
                  <fieldset className="questionnaire-options">
                    <legend>{question.allowMultiple ? "Choose one or more" : "Choose one"}</legend>
                    {question.options.map((option) => {
                      const selected = answer.optionIds.includes(option.id);
                      return (
                        <label className={`questionnaire-option${selected ? " is-selected" : ""}`} key={option.id}>
                          <input type={question.allowMultiple ? "checkbox" : "radio"} name={`question-${instanceId}-${question.id}`} checked={selected} onChange={() => chooseOption(option.id)} />
                          <span className="questionnaire-option-copy"><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                  {question.allowCustomAnswer !== false && (customAnswerOpen || answer.customAnswer ? (
                    <label className="questionnaire-custom-answer">
                      <Plus size={15} aria-hidden="true" />
                      <input autoFocus={customAnswerOpen} aria-label="Your own answer" type="text" maxLength={1000} value={answer.customAnswer} onChange={event => changeCustomAnswer(event.target.value)} placeholder="Write an answer of your own" />
                    </label>
                  ) : (
                    <button type="button" className="questionnaire-add-answer" onClick={() => setCustomAnswerOpen(true)}>
                      <span className="questionnaire-add-answer-icon"><Plus size={15} strokeWidth={2.2} /></span>
                      <span className="questionnaire-add-answer-copy"><strong>Add your own answer</strong></span>
                      <ChevronRight className="questionnaire-add-answer-arrow" size={16} />
                    </button>
                  ))}
                </>
              )}
              {error && <p className="questionnaire-error" role="alert">{error}</p>}
            </div>
            <footer className="questionnaire-dialog-footer">
              {step > 0 ? <button type="button" className="questionnaire-nav-button" disabled={submitting} onClick={() => navigate(step - 1)}><ChevronLeft size={16} /> Back</button> : <span />}
              {isReview ? (
                <button type="button" className="questionnaire-submit" disabled={submitting} onClick={submit}>{submitting ? <><LoaderCircle className="questionnaire-spinner" size={16} /> Submitting…</> : "Submit answers"}</button>
              ) : (
                <button type="button" className="questionnaire-next" onClick={nextStep}>{step === totalSteps - 1 ? "Review answers" : "Next"} <ChevronRight size={16} /></button>
              )}
            </footer>
          </section>
      )}
    </div>
  );
}
