"""Train a lightweight TF-IDF + LogisticRegression moderation model for DLink.

Downloads the public Davidson et al. hate-speech/offensive-language dataset to a
temporary file, trains the scikit-learn pipeline, prints evaluation metrics,
saves the compressed artifact to ``backend/ml/moderation_model.joblib``, and
deletes the temporary CSV immediately.
"""

from __future__ import annotations

import os
import tempfile
import urllib.request
from pathlib import Path

import joblib
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline

DATASET_URL = (
    "https://raw.githubusercontent.com/t-davidson/"
    "hate-speech-and-offensive-language/master/data/labeled_data.csv"
)
OUTPUT_PATH = Path(__file__).resolve().parent / "moderation_model.joblib"


def build_pipeline() -> Pipeline:
    return Pipeline(
        [
            (
                "tfidf",
                TfidfVectorizer(
                    lowercase=True,
                    ngram_range=(1, 2),
                    max_features=10000,
                    min_df=2,
                ),
            ),
            (
                "clf",
                LogisticRegression(
                    max_iter=1000,
                    class_weight="balanced",
                ),
            ),
        ]
    )


def main() -> None:
    tmp_fd, tmp_csv_path = tempfile.mkstemp(prefix="dlink_mod_", suffix=".csv")
    os.close(tmp_fd)
    try:
        print(f"Downloading dataset from {DATASET_URL} ...")
        urllib.request.urlretrieve(DATASET_URL, tmp_csv_path)

        df = pd.read_csv(tmp_csv_path)
        if "tweet" not in df.columns or "class" not in df.columns:
            raise ValueError("Expected 'tweet' and 'class' columns in dataset.")

        texts = df["tweet"].fillna("").astype(str)
        # Map class != 2 -> 1 (abusive/flag), class == 2 -> 0 (clean)
        labels = (df["class"] != 2).astype(int)

        X_train, X_test, y_train, y_test = train_test_split(
            texts,
            labels,
            test_size=0.2,
            random_state=42,
            stratify=labels,
        )

        print(f"Training on {len(X_train)} rows, evaluating on {len(X_test)} rows ...")
        pipeline = build_pipeline()
        pipeline.fit(X_train, y_train)

        preds = pipeline.predict(X_test)
        print("\nConfusion Matrix:")
        print(confusion_matrix(y_test, preds))
        print("\nClassification Report:")
        print(classification_report(y_test, preds, target_names=["clean (0)", "flag (1)"]))

        OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(pipeline, OUTPUT_PATH, compress=3)
        size_kb = OUTPUT_PATH.stat().st_size / 1024
        print(f"Saved model artifact to {OUTPUT_PATH} ({size_kb:.1f} KB)")
    finally:
        if os.path.exists(tmp_csv_path):
            os.remove(tmp_csv_path)
            print("Deleted temporary dataset CSV.")


if __name__ == "__main__":
    main()
