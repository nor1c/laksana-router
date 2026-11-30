"use client";

import { useState, useReducer } from "react";
import Modal from "@/shared/components/Modal";
import Input from "@/shared/components/Input";
import Button from "@/shared/components/Button";
import Badge from "@/shared/components/Badge";

function asyncReducer(state, action) {
  switch (action.type) {
    case "RESET": return { validating: false, validationResult: null, saving: false };
    case "VALIDATE_START": return { ...state, validating: true, validationResult: null };
    case "VALIDATE_DONE": return { ...state, validating: false, validationResult: action.result };
    case "SAVE_START": return { ...state, saving: true };
    case "SAVE_DONE": return { ...state, saving: false };
    default: return state;
  }
}

export default function EditConnectionModal({ isOpen, connection, onSave, onClose }) {
  const [formData, setFormData] = useState({
    name: "",
    priority: 1,
    apiKey: "",
  });
  const [async_, dispatch] = useReducer(asyncReducer, { validating: false, validationResult: null, saving: false });
  const { validating, validationResult, saving } = async_;

  const [prevConnection, setPrevConnection] = useState(connection);
  if (connection !== prevConnection) {
    setPrevConnection(connection);
    if (connection) {
      setFormData({
        name: connection.name || "",
        priority: connection.priority || 1,
        apiKey: "",
      });
      dispatch({ type: "RESET" });
    }
  }

  const handleValidate = async () => {
    if (!connection?.provider || !formData.apiKey) return;
    dispatch({ type: "VALIDATE_START" });
    try {
      const res = await fetch("/api/providers/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: connection.provider,
          apiKey: formData.apiKey,
        }),
      });
      const data = await res.json();
      dispatch({ type: "VALIDATE_DONE", result: data.valid ? "success" : "failed" });
    } catch {
      dispatch({ type: "VALIDATE_DONE", result: "failed" });
    }
  };

  const handleSubmit = async () => {
    if (!connection) return;
    dispatch({ type: "SAVE_START" });
    try {
      const updates = {
        name: formData.name,
        priority: formData.priority,
      };
      if (formData.apiKey) {
        updates.apiKey = formData.apiKey;
        let isValid = validationResult === "success";
        if (!isValid) {
          try {
            dispatch({ type: "VALIDATE_START" });
            const res = await fetch("/api/providers/validate", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                provider: connection.provider,
                apiKey: formData.apiKey,
              }),
            });
            const data = await res.json();
            isValid = !!data.valid;
            dispatch({ type: "VALIDATE_DONE", result: isValid ? "success" : "failed" });
          } catch {
            dispatch({ type: "VALIDATE_DONE", result: "failed" });
          }
        }
        if (isValid) {
          updates.testStatus = "active";
          updates.lastError = null;
          updates.lastErrorAt = null;
        }
      }

      await onSave(updates);
    } finally {
      dispatch({ type: "SAVE_DONE" });
    }
  };

  if (!connection) return null;

  return (
    <Modal isOpen={isOpen} title="Edit Connection" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <Input
          label="Name"
          value={formData.name}
          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          placeholder={isOAuth ? "Account name" : "Production Key"}
        />
            <div className="flex gap-2">
              <Input
                label="API Key"
                type="password"
                value={formData.apiKey}
                onChange={(e) => setFormData({ ...formData, apiKey: e.target.value })}
                placeholder="Enter new API key"
                hint="Leave blank to keep the current API key."
                className="flex-1"
              />
              <div className="pt-6">
                <Button onClick={handleValidate} disabled={!formData.apiKey || validating || saving} variant="secondary">
                  {validating ? "Checking..." : "Check"}
                </Button>
              </div>
            </div>
            {validationResult && (
              <Badge variant={validationResult === "success" ? "success" : "error"}>
                {validationResult === "success" ? "Valid" : "Invalid"}
              </Badge>
            )}

        <div className="flex gap-2">
          <Button
            onClick={handleSubmit}
            fullWidth
            disabled={saving}
          >
            {saving ? "Saving..." : "Save"}
          </Button>
          <Button onClick={onClose} variant="ghost" fullWidth>Cancel</Button>
        </div>
      </div>
    </Modal>
  );
}
