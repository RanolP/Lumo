import Lumo.Soundness.Theorems

open Lumo.Soundness.Core

/- Substituting an unevaluated computation under a value binder must shift its free value index. -/
#eval show IO Unit from do
  let body := Comp.fn [.tag "local"] [] (.var 0)
  let argument := Comp.force (.thunk (.ret (.var 0)))
  let expected := Comp.fn [.tag "local"] [] (.force (.thunk (.ret (.var 1))))
  assert! instantiate body [] [argument] == expected

/- Both namespaces retain their bound indices while outer arguments are substituted. -/
#eval show IO Unit from do
  let body := Comp.fn [.tag "local"] [.ret (.tag "local")]
    (.app (.var 1) [.var 1, .var 0] [.var 0])
  let argument := Comp.force (.thunk (.ret (.tag "argument")))
  let expected := Comp.fn [.tag "local"] [.ret (.tag "local")]
    (.app argument [.tag "argument", .var 0] [.var 0])
  assert! instantiate body [.tag "argument"] [argument] == expected

/- Nested tuple captures bind in the same left-to-right order used by instantiation. -/
#eval show IO Unit from do
  let pat := Pat.tuple [.capture, .tuple [.capture]]
  let ty := VTy.tuple [.tag "first", .tuple [.tag "second"]]
  assert! pat.arity == 2
  assert! pat.bindings ty == [.tag "first", .tag "second"]
  assert! unroll (.roll (.tag "payload")) == some (.tag "payload")

/- Unfolding a closed recursive type respects shadowing by an inner mu binder. -/
#eval show IO Unit from do
  let recursive := VTy.mu "X" (.union (.tag "nil") (.tuple [.var "X"]))
  let body := VTy.tuple [.var "X", .mu "X" (.var "X")]
  assert! body.subst "X" recursive == .tuple [recursive, .mu "X" (.var "X")]

namespace Lumo.Soundness.Core.Checks

/- Overlapping cases must select the first body and cannot step to the second body. -/
theorem overlapping_cases_first (p : Program) :
    Step p (.matchE (.tag "hit")
      [(.tag "hit", .ret (.tag "first")), (.tag "hit", .ret (.tag "second"))])
      (.ret (.tag "first")) ∧
    ∀ c, Step p (.matchE (.tag "hit")
      [(.tag "hit", .ret (.tag "first")), (.tag "hit", .ret (.tag "second"))]) c →
      c = .ret (.tag "first") := by
  constructor
  · have hs : Step p (.matchE (.tag "hit")
        [(.tag "hit", .ret (.tag "first")), (.tag "hit", .ret (.tag "second"))])
        (instantiate (.ret (.tag "first")) [] []) :=
      .matchCase .tag (pre := []) rfl (by simp) .tag .tag
    simpa only [instantiate, Comp.subst, Val.subst] using hs
  · intro c hstep
    cases hstep with
    | matchCase heval hcases hpre hpat hmatch =>
      rename_i w pre pat body post captures
      cases heval
      cases hmatch with
      | tag =>
        cases pre with
        | nil =>
          simp only [List.nil_append, List.cons.injEq, Prod.mk.injEq] at hcases
          rcases hcases with ⟨⟨_, rfl⟩, _⟩
          simp only [instantiate, Comp.subst, Val.subst]
        | cons head pre =>
          have hhead := (List.cons.inj hcases).1
          exact False.elim (hpre (.tag "hit") (.ret (.tag "first"))
            (by rw [hhead]; exact List.mem_cons_self) ⟨[], .tag⟩)
      | capture => cases hpat
    | matchValue heval hne =>
      cases heval
      exact False.elim (hne rfl)

def listBody : VTy := .union (.tuple [.tag "nil"]) (.tuple [.tag "cons", .tag "unit", .var "List"])
def listTy : VTy := .mu "List" listBody
def natBody : VTy := .union (.tag "zero") (.tuple [.tag "succ", .var "Nat"])
def natTy : VTy := .mu "Nat" natBody

theorem listWF : VWF [] listTy := by
  apply VWF.mu
  apply VWF.union
  · exact .tuple (by intro t ht; simp only [List.mem_singleton] at ht; subst ht; exact .tag)
  · apply VWF.tuple
    intro t ht
    simp only [List.mem_cons, List.not_mem_nil, or_false] at ht
    rcases ht with rfl | rfl | rfl
    · exact .tag
    · exact .tag
    · exact .var (by simp)

theorem natWF : VWF [] natTy := by
  apply VWF.mu
  apply VWF.union
  · exact .tag
  · apply VWF.tuple
    intro t ht
    simp only [List.mem_cons, List.not_mem_nil, or_false] at ht
    rcases ht with rfl | rfl
    · exact .tag
    · exact .var (by simp)

theorem listUnfold : listBody.subst "List" listTy =
    .union (.tuple [.tag "nil"]) (.tuple [.tag "cons", .tag "unit", listTy]) := by
  simp [listBody, VTy.subst]

theorem natUnfold : natBody.subst "Nat" natTy =
    .union (.tag "zero") (.tuple [.tag "succ", natTy]) := by
  simp [natBody, VTy.subst]

def nilPat : Pat := .tuple [.tag "nil"]
def consPat : Pat := .tuple [.tag "cons", .capture, .capture]
def nilBody : Comp := .ret (.roll (.tag "zero"))
def consBody : Comp := .letE (.app (.global "len") [.var 1] [])
  (.ret (.roll (.tuple [.tag "succ", .var 0])))
def lengthCases : List (Pat × Comp) := [(nilPat, nilBody), (consPat, consBody)]
def lengthDecl : Decl := ⟨"len", [listTy], [], .ret natTy, .matchE (.unroll (.var 0)) lengthCases⟩
def lengthProgram : Program := [lengthDecl]

theorem lengthExhaustive : Exhaustive (listBody.subst "List" listTy) lengthCases := by
  intro v hs
  have hv := shape_view hs
  rw [listUnfold] at hv
  cases hv with
  | left hv =>
    cases hv with
    | tuple hv =>
      cases hv with
      | cons htag ht =>
        cases htag
        cases ht
        exact ⟨nilPat, nilBody, [], by simp [lengthCases], .tuple (.cons .tag .nil)⟩
  | right hv =>
    cases hv with
    | tuple hv =>
      cases hv with
      | cons htag ht =>
        cases htag
        cases ht with
        | cons hhead ht =>
          cases ht with
          | cons htail ht =>
            cases ht
            exact ⟨consPat, consBody, _, by simp [lengthCases],
              .tuple (.cons .tag (.cons .capture (.cons .capture .nil)))⟩

theorem length_typed : CompTy lengthProgram.signature [] []
    (.fn lengthDecl.values lengthDecl.computations lengthDecl.body) (.fn [listTy] [] (.ret natTy)) := by
  change CompTy lengthProgram.signature [] []
    (.fn [listTy] [] (.matchE (.unroll (.var 0)) lengthCases)) (.fn [listTy] [] (.ret natTy))
  apply CompTy.fn
  · intro t ht; simp only [List.mem_singleton] at ht; subst ht; exact listWF
  · simp
  · exact .ret natWF
  · apply CompTy.matchE (ValTy.unroll (.var rfl) listWF) lengthExhaustive
    change CasesTy lengthProgram.signature [listTy] [] (listBody.subst "List" listTy) lengthCases (.ret natTy)
    rw [listUnfold]
    apply CasesTy.cons CasePattern.tuple
    · change CompTy lengthProgram.signature [listTy] [] nilBody (.ret natTy)
      apply CompTy.ret
      apply ValTy.roll natWF
      change ValTy lengthProgram.signature [listTy] [] (.tag "zero") (natBody.subst "Nat" natTy)
      rw [natUnfold]
      exact .sub .tag .unionLeft (by rw [← natUnfold]; exact wf_unfold natWF)
    · apply CasesTy.cons CasePattern.tuple
      · change CompTy lengthProgram.signature
          [.union .never (.tag "unit"), .union .never listTy, listTy] [] consBody (.ret natTy)
        apply CompTy.letE (t := natTy)
        · apply CompTy.app (ts := [listTy]) (rs := [])
          · exact .global (by simp [lengthProgram, lengthDecl, Program.signature])
          · exact .cons (.sub (.var rfl) (.unionElim .never .refl) listWF) .nil
          · exact .nil
        · apply CompTy.ret
          apply ValTy.roll natWF
          change ValTy lengthProgram.signature
            (natTy :: [.union .never (.tag "unit"), .union .never listTy, listTy]) []
            (.tuple [.tag "succ", .var 0]) (natBody.subst "Nat" natTy)
          rw [natUnfold]
          exact .sub (.tuple (.cons .tag (.cons (.var rfl) .nil))) .unionRight
            (by rw [← natUnfold]; exact wf_unfold natWF)
      · exact .nil

theorem length_program_typed : lengthProgram.WellTyped := by
  constructor
  · simp [lengthProgram]
  · intro d hd
    simp only [lengthProgram, List.mem_singleton] at hd
    subst hd
    refine ⟨?_, by simp [lengthDecl], .ret natWF, ?_⟩
    · intro t ht
      simp only [lengthDecl, List.mem_singleton] at ht
      subst ht
      exact listWF
    · have h := fn_origin length_typed lengthDecl.values lengthDecl.computations lengthDecl.body rfl
      obtain ⟨r, _, _, hb, hs, _⟩ := h
      have hr := (subC_inv hs).2.2
      exact .sub (by simpa [lengthDecl] using hb) hr (.ret natWF)

/- A recursive parameter must unfold after instantiation, before the match inspects it. -/
#eval show IO Unit from do
  let nil := Val.roll (.tuple [.tag "nil"])
  let cons := Val.roll (.tuple [.tag "cons", .tag "unit", nil])
  assert! instantiate lengthDecl.body [nil] [] == .matchE (.tuple [.tag "nil"]) lengthCases
  assert! instantiate lengthDecl.body [cons] [] == .matchE (.tuple [.tag "cons", .tag "unit", nil]) lengthCases

end Lumo.Soundness.Core.Checks
