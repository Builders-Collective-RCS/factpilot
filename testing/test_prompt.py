import csv
import requests
from config import GEMINI_API_KEY

API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
MODEL = "gemini-3.5-flash-lite"

TEST_CLAIMS = [
    {"claim": "Water boils at 100°C at standard atmospheric pressure.", "expected": "True"},
    {"claim": "The Earth is the center of the solar system.", "expected": "False"},
    {"claim": "Humans need oxygen to carry out aerobic cellular respiration.", "expected": "True"},
    {"claim": "The first successful powered airplane flight was made by the Wright brothers in 1903.", "expected": "True"},
    {"claim": "The Great Wall of China is visible from the Moon with the naked eye.", "expected": "False"},
    {"claim": "The Roman Empire existed before the construction of the Great Pyramid of Giza.", "expected": "False"},
    {"claim": "The Pacific Ocean is the largest ocean on Earth.", "expected": "True"},
    {"claim": "Africa is the largest continent by land area.", "expected": "False"},
    {"claim": "Mount Everest is the highest mountain above sea level.", "expected": "True"},
    {"claim": "The World Wide Web was invented by Tim Berners-Lee.", "expected": "True"},
    {"claim": "JavaScript and Java are the same programming language.", "expected": "False"},
    {"claim": "An IP address can be used to identify a device or network connection on a network.", "expected": "True"},
    {"claim": "Humans have 46 chromosomes in most of their body cells.", "expected": "True"},
    {"claim": "Antibiotics are effective against viruses such as influenza.", "expected": "False"},
    {"claim": "The Sun is a star.", "expected": "True"},
    {"claim": "Mars is closer to the Sun than Earth is.", "expected": "False"},
    {"claim": "A prime number has exactly two positive factors: 1 and itself.", "expected": "True"},
    {"claim": "The square root of 81 is 8.", "expected": "False"},
]

HARD_CLAIMS = [
    {"claim": "Humans share about 50% of their DNA with bananas.", "expected": "Misleading"},
    {"claim": "Coffee dehydrates you.", "expected": "Misleading"},
    {"claim": "Pizza is the best food in the world.", "expected": "Opinion"},
    {"claim": "Modern art is not real art.", "expected": "Opinion"},
    {"claim": "Pluto is the ninth planet in our solar system.", "expected": "Outdated"},
    {"claim": "The world's tallest building is the Petronas Towers.", "expected": "Outdated"},
    {"claim": "Coffee is good for your health.", "expected": "Ambiguous"},
    {"claim": "Video games cause violent behavior in teenagers.", "expected": "Ambiguous"},
]

def fact_check(claim):
    """Send one claim to Gemini and return the raw parsed JSON response."""
    prompt = (
        "Fact check this claim: " + claim +
        "\n\nRespond concisely — 2 to 4 sentences maximum. "
        "Start your response with exactly one of these labels followed by a colon: "
        "TRUE, FALSE, MISLEADING, OPINION, OUTDATED, or UNCLEAR. "
        "Then give a brief explanation."
    )

    response = requests.post(
        API_URL,
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": GEMINI_API_KEY
        },
        json={
            "model": MODEL,
            "input": prompt,
            "tools": [{"type": "google_search"}]
        }
    )
    response.raise_for_status()
    return response.json()


def extract_answer(data):
    """Pull the verdict text out of the response's steps array."""
    model_output_step = next(
        step for step in data["steps"] if step["type"] == "model_output"
    )
    text_block = next(
        block for block in model_output_step["content"] if block["type"] == "text"
    )
    return text_block["text"]


def run_batch_test(claims, output_file="results.csv"):
    """Run every claim through fact_check(), saving claim + expected + actual response to a CSV."""
    with open(output_file, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["claim", "expected", "response"])

        for item in claims:
            claim = item["claim"]
            expected = item["expected"]
            print(f"Checking: {claim}")
            try:
                data = fact_check(claim)
                answer = extract_answer(data)
            except Exception as e:
                answer = f"ERROR: {e}"
            writer.writerow([claim, expected, answer])

    print(f"Done. Results saved to {output_file}")


if __name__ == "__main__":
    run_batch_test(TEST_CLAIMS, output_file="results.csv")
    run_batch_test(HARD_CLAIMS, output_file="hard_results.csv")