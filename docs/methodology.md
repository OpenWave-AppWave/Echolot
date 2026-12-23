# Methodology

What Echolot measures and how to read it. This page describes the method; the README says which parts already work.

## Five stages

An assistant that answers a buying question searches the web, picks results, fetches pages, reads passages and cites
some of them. A site can drop out at each step:

1. **Index:** search engines hold the current version of the page.
2. **Candidate:** the page or the business listing ranks for the question.
3. **Fetch:** a bot that runs no JavaScript gets the content.
4. **Understanding:** a passage makes sense on its own.
5. **Citation:** the passage has a fact others do not have.

The stages work in order. The lowest stage counted from the top is the bottleneck, and work starts there.

## How answers are measured

- The set of questions is approved once and frozen. A changed set is a new version; versions are never mixed.
- Buying questions are asked three times per platform, because answers differ between attempts. Presence is a fraction.
- The spread between repetitions at point zero is the noise. A later change inside it is not reported as a change.
- Country, language, city, date and model are stored with every answer, together with its text and sources.
- An error or an empty response is collected again. It is never counted as "the site is absent".
- Some platforms are read through their real interface, others through the model's API. The report says which.

## What the result does not say

A score compares a site with itself over time, not with other sites. A change in answers after a change on the site is
evidence, not proof, unless the answer cites the changed page. Nobody can promise a place in an AI answer or the date
it appears, and Echolot does not.

Test names in the code start with identifiers in square brackets, such as `[W5.3]`. They refer to the team's internal
checklist of the method.
