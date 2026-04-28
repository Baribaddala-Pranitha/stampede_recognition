import numpy as np
from sklearn.ensemble import RandomForestClassifier
import pickle
import os

def create_dummy_model(model_path="ml/models/rf_model.pkl"):
    os.makedirs(os.path.dirname(model_path), exist_ok=True)
    # Features: [density_max, density_variance, velocity_mean, velocity_variance, direction_entropy]
    # Synthetic data
    X = []
    y = []
    
    # Low risk
    for _ in range(500):
        X.append([
            np.random.uniform(0, 0.2), # density max
            np.random.uniform(0, 0.05), # density var
            np.random.uniform(0, 2), # vel mean
            np.random.uniform(0, 1), # vel var
            np.random.uniform(0, 1)  # dir entropy
        ])
        y.append(0) # 0-30
        
    # Medium risk
    for _ in range(500):
        X.append([
            np.random.uniform(0.2, 0.6),
            np.random.uniform(0.05, 0.2),
            np.random.uniform(2, 5),
            np.random.uniform(1, 3),
            np.random.uniform(1, 2)
        ])
        y.append(1) # 31-70
        
    # High risk
    for _ in range(500):
        X.append([
            np.random.uniform(0.6, 1.0),
            np.random.uniform(0.2, 0.5),
            np.random.uniform(5, 10),
            np.random.uniform(3, 8),
            np.random.uniform(2, 4)
        ])
        y.append(2) # 71-100

    clf = RandomForestClassifier(n_estimators=50, random_state=42)
    clf.fit(X, y)
    
    with open(model_path, 'wb') as f:
        pickle.dump(clf, f)
    print(f"Model saved to {model_path}")

if __name__ == "__main__":
    create_dummy_model()
