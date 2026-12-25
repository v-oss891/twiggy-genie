/**
 * Decides in code whether a message is a plain yes. The agent cannot place an order without it.
 * It is strict on purpose: "yes but make it two" is a change, not a yes, and a wrong "no" only costs one more question.
 */
const YES = /\b(yes|yep|yeah|yup|ya|ok|okay|sure|confirm|confirmed|proceed|go ahead|place (it|the order|my order|order)|order it|do it|looks good|sounds good|haan|han|haa|ha ji|haan ji|ji haan|theek hai|thik hai|kar do|kardo|mangwa do|mangwao)\b|हाँ|हां|ठीक है|कर दो/i;
const NOT_YES = /\b(no|nope|not|don'?t|do not|never|wait|stop|cancel|change|instead|but|swap|replace|remove|add|without|less|more|make it|nahi|nahin|nah|mat|ruko|lekin|badal\w*|hatao)\b|नहीं|मत|रुको|\?/i;

export function isPlainYes(message: string): boolean {
  return message.length <= 80 && YES.test(message) && !NOT_YES.test(message);
}
