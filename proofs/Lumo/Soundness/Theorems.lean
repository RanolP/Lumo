import Lumo.Soundness.Core

namespace Lumo.Soundness.Core

def CTy.kind : CTy → Nat
  | .ret _ => 0
  | .fn .. => 1
  | .bundle _ => 2

theorem subC_kind {a b : CTy} (h : SubC a b) : a.kind = b.kind := by
  induction h using SubC.rec
      (motive_1 := fun _ _ _ => True)
      (motive_3 := fun _ _ _ => True)
      (motive_4 := fun _ _ _ => True)
      (motive_5 := fun _ _ _ => True)
  all_goals simp_all [CTy.kind]

def OnlyMu (x : String) (body : VTy) : VTy → Prop
  | .never => True
  | .union a b => OnlyMu x body a ∧ OnlyMu x body b
  | .mu y t => y = x ∧ t = body
  | _ => False

theorem subV_onlyMu {a b : VTy} (h : SubV a b) :
    ∀ x t, OnlyMu x t b → OnlyMu x t a := by
  induction h using SubV.rec
      (motive_2 := fun _ _ _ => True)
      (motive_3 := fun _ _ _ => True)
      (motive_4 := fun _ _ _ => True)
      (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [OnlyMu]
  all_goals grind

theorem val_roll_inv {sig Γ Δ v T} (h : ValTy sig Γ Δ v T) :
    ∀ w x t, v = .roll w → OnlyMu x t T →
      ValTy sig Γ Δ w (t.subst x (.mu x t)) := by
  induction h using ValTy.rec
      (motive_2 := fun _ _ _ _ _ => True)
      (motive_3 := fun _ _ _ _ _ => True)
      (motive_4 := fun _ _ _ _ _ => True)
      (motive_5 := fun _ _ _ _ _ => True)
      (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try trivial
  case roll wf hv ih =>
    intro w x t eq hm
    cases eq
    simp only [OnlyMu] at hm
    rcases hm with ⟨rfl, rfl⟩
    exact hv
  case sub hv hs wf ih =>
    intro w x t eq hm
    exact ih w x t eq (subV_onlyMu hs x t hm)
  all_goals first | exact True.intro | (intro w x t eq hm; cases eq)

theorem unrollValue_typed {sig Γ Δ v x t}
    (h : ValTy sig Γ Δ v (.mu x t)) (wf : VWF [] (.mu x t)) :
    ValTy sig Γ Δ (unrollValue v) (t.subst x (.mu x t)) := by
  cases v with
  | roll w =>
    exact val_roll_inv h w x t rfl ⟨rfl, rfl⟩
  | var i =>
    exact ValTy.unroll h wf
  | tag name =>
    exact ValTy.unroll h wf
  | tuple fields =>
    exact ValTy.unroll h wf
  | thunk c =>
    exact ValTy.unroll h wf
  | unroll w =>
    exact ValTy.unroll h wf

theorem bindings_length (p : Pat) : ∀ t, (p.bindings t).length = p.arity := by
  exact Pat.rec
      (motive_1 := fun p => ∀ t, (p.bindings t).length = p.arity)
      (motive_2 := fun ps => ∀ t i, (patternBindings ps t i).length = (ps.map Pat.arity).sum)
    (fun _ _ => by simp [Pat.bindings, Pat.arity])
    (fun _ => by simp [Pat.bindings, Pat.arity])
    (fun ps ih t => by simpa only [Pat.bindings, Pat.arity] using ih t 0)
    (by intros; simp [patternBindings])
    (fun p ps ihp ihps t i => by
      simp only [patternBindings, List.length_append, ihp, ihps, List.map_cons, List.sum_cons]) p

theorem exhaustive_map {t bs} (h : Exhaustive t bs) (f : Pat → Comp → Comp) :
    Exhaustive t (bs.map fun pb => (pb.1, f pb.1 pb.2)) := by
  intro v hv
  obtain ⟨p, b, captures, hm, hp⟩ := h v hv
  exact ⟨p, f p b, captures, List.mem_map.mpr ⟨(p, b), hm, rfl⟩, hp⟩

theorem upRen_lookup {α : Type} {Γ Γ' : List α} {ρ : Nat → Nat}
    (h : ∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some t) (front : List α) :
    ∀ i t, (front ++ Γ)[i]? = some t →
      (front ++ Γ')[upRen front.length ρ i]? = some t := by
  intro i t hi
  by_cases small : i < front.length
  · simpa only [upRen, ite_eq_left small, List.getElem?_append_left small] using hi
  · have large : front.length ≤ i := by omega
    rw [List.getElem?_append_right large] at hi
    simp only [upRen, ite_eq_right small]
    rw [List.getElem?_append_right (by omega), Nat.add_sub_cancel_left]
    exact h _ _ hi

macro "prove_rename" rec:ident sg:ident hh:ident rv:ident rc:ident hv:ident hc:ident : tactic => `(tactic|
  (
    refine $rec
      (motive_1 := fun Γ Δ v t _ => ∀ {Γ' Δ'} (ρv ρc : Nat → Nat), (∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t) → (∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) → ValTy $sg Γ' Δ' (v.rename ρv ρc) t)
      (motive_2 := fun Γ Δ c r _ => ∀ {Γ' Δ'} (ρv ρc : Nat → Nat), (∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t) → (∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) → CompTy $sg Γ' Δ' (c.rename ρv ρc) r)
      (motive_3 := fun Γ Δ vs ts _ => ∀ {Γ' Δ'} (ρv ρc : Nat → Nat), (∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t) → (∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) → ValsTy $sg Γ' Δ' (vs.map (Val.rename ρv ρc)) ts)
      (motive_4 := fun Γ Δ cs rs _ => ∀ {Γ' Δ'} (ρv ρc : Nat → Nat), (∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t) → (∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) → CompsTy $sg Γ' Δ' (cs.map (Comp.rename ρv ρc)) rs)
      (motive_5 := fun Γ Δ fs ts _ => ∀ {Γ' Δ'} (ρv ρc : Nat → Nat), (∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t) → (∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) → FieldsTy $sg Γ' Δ' (fs.map (fun f => (f.1, f.2.rename ρv ρc))) ts)
      (motive_6 := fun Γ Δ t bs r _ => ∀ {Γ' Δ'} (ρv ρc : Nat → Nat), (∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t) → (∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) → CasesTy $sg Γ' Δ' t (bs.map (fun pb => (pb.1, pb.2.rename (upRen pb.1.arity ρv) ρc))) r)
      ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh $rv $rc $hv $hc
    · intro Γ i t Δ hi Γ' Δ' ρv ρc hv hc
      simpa only [Val.rename] using ValTy.var (hv _ _ hi)
    · intro Γ Δ t Γ' Δ' ρv ρc hv hc
      simpa only [Val.rename] using (ValTy.tag (sig := $sg) (Γ := Γ') (Δ := Δ') (t := t))
    · intro Γ Δ vs ts hs ih Γ' Δ' ρv ρc hv hc
      simpa only [Val.rename] using ValTy.tuple (ih ρv ρc hv hc)
    · intro Γ Δ c r hb ih Γ' Δ' ρv ρc hv hc
      simpa only [Val.rename] using ValTy.thunk (ih ρv ρc hv hc)
    · intro x t Γ Δ v wf hh ih Γ' Δ' ρv ρc hv hc
      simpa only [Val.rename] using ValTy.roll wf (ih ρv ρc hv hc)
    · intro Γ Δ v x t hh wf ih Γ' Δ' ρv ρc hv hc
      simpa only [Val.rename] using ValTy.unroll (ih ρv ρc hv hc) wf
    · intro Γ Δ v t u hh hs wf ih Γ' Δ' ρv ρc hv hc
      exact ValTy.sub (ih ρv ρc hv hc) hs wf
    · intro Δ i r Γ hi Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.var (hc _ _ hi)
    · intro Γ Δ v t hh ih Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.ret (ih ρv ρc hv hc)
    · intro Γ Δ c t b r ha hb iha ihb Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.letE (iha ρv ρc hv hc) (ihb (upRen 1 ρv) ρc (upRen_lookup hv [t]) hc)
    · intro Γ Δ v r hh ih Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.force (ih ρv ρc hv hc)
    · intro vs cs r Γ Δ b wv wc wr hb ih Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.fn wv wc wr (ih _ _ (upRen_lookup hv vs) (upRen_lookup hc cs))
    · intro Γ Δ f ts rs r vs cs hf hs ha ihf ihs iha Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.app (ihf ρv ρc hv hc) (ihs ρv ρc hv hc) (iha ρv ρc hv hc)
    · intro n r Γ Δ hi Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.global (Γ := Γ') (Δ := Δ') hi
    · intro Γ Δ fs ts hs hn ih Γ' Δ' ρv ρc hv hc
      simp only [Comp.rename]
      apply CompTy.bundle (ih ρv ρc hv hc)
      simpa only [List.map_map, Function.comp_def] using hn
    · intro Γ Δ c ts tag r hh hi ih Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.bundleApp (ih ρv ρc hv hc) hi
    · intro Γ Δ v t bs r hh he hs ihv ihs Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.matchE (ihv ρv ρc hv hc) (exhaustive_map he (fun p b => b.rename (upRen p.arity ρv) ρc)) (ihs ρv ρc hv hc)
    · intro Γ Δ v t b r hh hb ihv ihb Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.dup (ihv ρv ρc hv hc) (ihb (upRen 1 ρv) ρc (upRen_lookup hv [t]) hc)
    · intro Γ Δ v t hh ih Γ' Δ' ρv ρc hv hc
      simpa only [Comp.rename] using CompTy.drop (ih ρv ρc hv hc)
    · intro Γ Δ c r q hh hs wf ih Γ' Δ' ρv ρc hv hc
      exact CompTy.sub (ih ρv ρc hv hc) hs wf
    · intro Γ Δ Γ' Δ' ρv ρc hv hc
      simpa only [List.map_nil] using (ValsTy.nil (sig := $sg) (Γ := Γ') (Δ := Δ'))
    · intro Γ Δ v t vs ts hh ht ihh iht Γ' Δ' ρv ρc hv hc
      simpa only [List.map_cons] using ValsTy.cons (ihh ρv ρc hv hc) (iht ρv ρc hv hc)
    · intro Γ Δ Γ' Δ' ρv ρc hv hc
      simpa only [List.map_nil] using (CompsTy.nil (sig := $sg) (Γ := Γ') (Δ := Δ'))
    · intro Γ Δ c r cs rs hh ht ihh iht Γ' Δ' ρv ρc hv hc
      simpa only [List.map_cons] using CompsTy.cons (ihh ρv ρc hv hc) (iht ρv ρc hv hc)
    · intro Γ Δ Γ' Δ' ρv ρc hv hc
      simpa only [List.map_nil] using (FieldsTy.nil (sig := $sg) (Γ := Γ') (Δ := Δ'))
    · intro Γ Δ c r cs rs tag hh ht ihh iht Γ' Δ' ρv ρc hv hc
      simpa only [List.map_cons] using FieldsTy.cons (ihh ρv ρc hv hc) (iht ρv ρc hv hc)
    · intro Γ Δ t r Γ' Δ' ρv ρc hv hc
      simpa only [List.map_nil] using (CasesTy.nil (sig := $sg) (Γ := Γ') (Δ := Δ') (t := t) (r := r))
    · intro pat t Γ Δ b r bs hp hb ht ihb iht Γ' Δ' ρv ρc hv hc
      simp only [List.map_cons]
      apply CasesTy.cons hp
      · have hbody := ihb _ ρc (upRen_lookup hv (pat.bindings t)) hc
        simpa only [bindings_length, List.nil_append, List.length_nil] using hbody
      · exact iht ρv ρc hv hc))

theorem rename_val {sig Γ Δ v t} (h : ValTy sig Γ Δ v t)
    {Γ' Δ'} (ρv ρc : Nat → Nat)
    (hv : ∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t)
    (hc : ∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) :
    ValTy sig Γ' Δ' (v.rename ρv ρc) t := by
  prove_rename ValTy.rec sig h ρv ρc hv hc

theorem rename_comp {sig Γ Δ c r} (h : CompTy sig Γ Δ c r)
    {Γ' Δ'} (ρv ρc : Nat → Nat)
    (hv : ∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t)
    (hc : ∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) :
    CompTy sig Γ' Δ' (c.rename ρv ρc) r := by
  prove_rename CompTy.rec sig h ρv ρc hv hc

theorem rename_vals {sig Γ Δ vs ts} (h : ValsTy sig Γ Δ vs ts)
    {Γ' Δ'} (ρv ρc : Nat → Nat)
    (hv : ∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t)
    (hc : ∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) :
    ValsTy sig Γ' Δ' (vs.map (Val.rename ρv ρc)) ts := by
  prove_rename ValsTy.rec sig h ρv ρc hv hc

theorem rename_comps {sig Γ Δ cs rs} (h : CompsTy sig Γ Δ cs rs)
    {Γ' Δ'} (ρv ρc : Nat → Nat)
    (hv : ∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t)
    (hc : ∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) :
    CompsTy sig Γ' Δ' (cs.map (Comp.rename ρv ρc)) rs := by
  prove_rename CompsTy.rec sig h ρv ρc hv hc

theorem rename_fields {sig Γ Δ fs ts} (h : FieldsTy sig Γ Δ fs ts)
    {Γ' Δ'} (ρv ρc : Nat → Nat)
    (hv : ∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t)
    (hc : ∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) :
    FieldsTy sig Γ' Δ' (fs.map (fun f => (f.1, f.2.rename ρv ρc))) ts := by
  prove_rename FieldsTy.rec sig h ρv ρc hv hc

theorem rename_cases {sig Γ Δ bs r u} (h : CasesTy sig Γ Δ u bs r)
    {Γ' Δ'} (ρv ρc : Nat → Nat)
    (hv : ∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some t)
    (hc : ∀ i r, Δ[i]? = some r → Δ'[ρc i]? = some r) :
    CasesTy sig Γ' Δ' u (bs.map (fun pb => (pb.1, pb.2.rename (upRen pb.1.arity ρv) ρc))) r := by
  prove_rename CasesTy.rec sig h ρv ρc hv hc

theorem shift_lookup {α : Type} (front Γ : List α) {i t} (h : Γ[i]? = some t) :
    (front ++ Γ)[front.length + i]? = some t := by
  rw [List.getElem?_append_right (by omega), Nat.add_sub_cancel_left]
  exact h

theorem upVal_typed {sig Γ Γ' Δ' σ}
    (h : ∀ i t, Γ[i]? = some t → ValTy sig Γ' Δ' (σ i) t)
    (vs : List VTy) (cs : List CTy) :
    ∀ i t, (vs ++ Γ)[i]? = some t →
      ValTy sig (vs ++ Γ') (cs ++ Δ') (upVal vs.length cs.length σ i) t := by
  intro i t hi
  unfold upVal
  split
  · exact ValTy.var (by simpa only [List.getElem?_append_left (by assumption)] using hi)
  · rename_i hn
    rw [List.getElem?_append_right (by omega)] at hi
    exact rename_val (h _ _ hi) _ _ (fun _ _ => shift_lookup vs Γ') (fun _ _ => shift_lookup cs Δ')

theorem upComp_typed {sig Δ Γ' Δ' σ}
    (h : ∀ i r, Δ[i]? = some r → CompTy sig Γ' Δ' (σ i) r)
    (vs : List VTy) (cs : List CTy) :
    ∀ i r, (cs ++ Δ)[i]? = some r →
      CompTy sig (vs ++ Γ') (cs ++ Δ') (upComp vs.length cs.length σ i) r := by
  intro i r hi
  unfold upComp
  split
  · exact CompTy.var (by simpa only [List.getElem?_append_left (by assumption)] using hi)
  · rename_i hn
    rw [List.getElem?_append_right (by omega)] at hi
    exact rename_comp (h _ _ hi) _ _ (fun _ _ => shift_lookup vs Γ') (fun _ _ => shift_lookup cs Δ')

macro "prove_subst" rec:ident sg:ident hh:ident rv:ident rc:ident hv:ident hc:ident : tactic => `(tactic|
  (
    refine $rec
      (motive_1 := fun Γ Δ v t _ => ∀ {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp), (∀ i t, Γ[i]? = some t → ValTy $sg Γ' Δ' (ρv i) t) → (∀ i r, Δ[i]? = some r → CompTy $sg Γ' Δ' (ρc i) r) → ValTy $sg Γ' Δ' (v.subst ρv ρc) t)
      (motive_2 := fun Γ Δ c r _ => ∀ {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp), (∀ i t, Γ[i]? = some t → ValTy $sg Γ' Δ' (ρv i) t) → (∀ i r, Δ[i]? = some r → CompTy $sg Γ' Δ' (ρc i) r) → CompTy $sg Γ' Δ' (c.subst ρv ρc) r)
      (motive_3 := fun Γ Δ vs ts _ => ∀ {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp), (∀ i t, Γ[i]? = some t → ValTy $sg Γ' Δ' (ρv i) t) → (∀ i r, Δ[i]? = some r → CompTy $sg Γ' Δ' (ρc i) r) → ValsTy $sg Γ' Δ' (vs.map (Val.subst ρv ρc)) ts)
      (motive_4 := fun Γ Δ cs rs _ => ∀ {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp), (∀ i t, Γ[i]? = some t → ValTy $sg Γ' Δ' (ρv i) t) → (∀ i r, Δ[i]? = some r → CompTy $sg Γ' Δ' (ρc i) r) → CompsTy $sg Γ' Δ' (cs.map (Comp.subst ρv ρc)) rs)
      (motive_5 := fun Γ Δ fs ts _ => ∀ {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp), (∀ i t, Γ[i]? = some t → ValTy $sg Γ' Δ' (ρv i) t) → (∀ i r, Δ[i]? = some r → CompTy $sg Γ' Δ' (ρc i) r) → FieldsTy $sg Γ' Δ' (fs.map (fun f => (f.1, f.2.subst ρv ρc))) ts)
      (motive_6 := fun Γ Δ t bs r _ => ∀ {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp), (∀ i t, Γ[i]? = some t → ValTy $sg Γ' Δ' (ρv i) t) → (∀ i r, Δ[i]? = some r → CompTy $sg Γ' Δ' (ρc i) r) → CasesTy $sg Γ' Δ' t (bs.map (fun pb => (pb.1, pb.2.subst (upVal pb.1.arity 0 ρv) (upComp pb.1.arity 0 ρc)))) r)
      ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh $rv $rc $hv $hc
    · intro Γ i t Δ hi Γ' Δ' ρv ρc hv hc
      simpa only [Val.subst] using (hv _ _ hi)
    · intro Γ Δ t Γ' Δ' ρv ρc hv hc
      simpa only [Val.subst] using (ValTy.tag (sig := $sg) (Γ := Γ') (Δ := Δ') (t := t))
    · intro Γ Δ vs ts hs ih Γ' Δ' ρv ρc hv hc
      simpa only [Val.subst] using ValTy.tuple (ih ρv ρc hv hc)
    · intro Γ Δ c r hb ih Γ' Δ' ρv ρc hv hc
      simpa only [Val.subst] using ValTy.thunk (ih ρv ρc hv hc)
    · intro x t Γ Δ v wf hh ih Γ' Δ' ρv ρc hv hc
      simpa only [Val.subst] using ValTy.roll wf (ih ρv ρc hv hc)
    · intro Γ Δ v x t hh wf ih Γ' Δ' ρv ρc hv hc
      simpa only [Val.subst] using unrollValue_typed (ih ρv ρc hv hc) wf
    · intro Γ Δ v t u hh hs wf ih Γ' Δ' ρv ρc hv hc
      exact ValTy.sub (ih ρv ρc hv hc) hs wf
    · intro Δ i r Γ hi Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using (hc _ _ hi)
    · intro Γ Δ v t hh ih Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using CompTy.ret (ih ρv ρc hv hc)
    · intro Γ Δ c t b r ha hb iha ihb Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using CompTy.letE (iha ρv ρc hv hc) (ihb (upVal 1 0 ρv) (upComp 1 0 ρc) (upVal_typed hv [t] []) (upComp_typed hc [t] []))
    · intro Γ Δ v r hh ih Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using CompTy.force (ih ρv ρc hv hc)
    · intro vs cs r Γ Δ b wv wc wr hb ih Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using CompTy.fn wv wc wr (ih _ _ (upVal_typed hv vs cs) (upComp_typed hc vs cs))
    · intro Γ Δ f ts rs r vs cs hf hs ha ihf ihs iha Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using CompTy.app (ihf ρv ρc hv hc) (ihs ρv ρc hv hc) (iha ρv ρc hv hc)
    · intro n r Γ Δ hi Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using CompTy.global (Γ := Γ') (Δ := Δ') hi
    · intro Γ Δ fs ts hs hn ih Γ' Δ' ρv ρc hv hc
      simp only [Comp.subst]
      apply CompTy.bundle (ih ρv ρc hv hc)
      simpa only [List.map_map, Function.comp_def] using hn
    · intro Γ Δ c ts tag r hh hi ih Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using CompTy.bundleApp (ih ρv ρc hv hc) hi
    · intro Γ Δ v t bs r hh he hs ihv ihs Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using CompTy.matchE (ihv ρv ρc hv hc) (exhaustive_map he (fun p b => b.subst (upVal p.arity 0 ρv) (upComp p.arity 0 ρc))) (ihs ρv ρc hv hc)
    · intro Γ Δ v t b r hh hb ihv ihb Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using CompTy.dup (ihv ρv ρc hv hc) (ihb (upVal 1 0 ρv) (upComp 1 0 ρc) (upVal_typed hv [t] []) (upComp_typed hc [t] []))
    · intro Γ Δ v t hh ih Γ' Δ' ρv ρc hv hc
      simpa only [Comp.subst] using CompTy.drop (ih ρv ρc hv hc)
    · intro Γ Δ c r q hh hs wf ih Γ' Δ' ρv ρc hv hc
      exact CompTy.sub (ih ρv ρc hv hc) hs wf
    · intro Γ Δ Γ' Δ' ρv ρc hv hc
      simpa only [List.map_nil] using (ValsTy.nil (sig := $sg) (Γ := Γ') (Δ := Δ'))
    · intro Γ Δ v t vs ts hh ht ihh iht Γ' Δ' ρv ρc hv hc
      simpa only [List.map_cons] using ValsTy.cons (ihh ρv ρc hv hc) (iht ρv ρc hv hc)
    · intro Γ Δ Γ' Δ' ρv ρc hv hc
      simpa only [List.map_nil] using (CompsTy.nil (sig := $sg) (Γ := Γ') (Δ := Δ'))
    · intro Γ Δ c r cs rs hh ht ihh iht Γ' Δ' ρv ρc hv hc
      simpa only [List.map_cons] using CompsTy.cons (ihh ρv ρc hv hc) (iht ρv ρc hv hc)
    · intro Γ Δ Γ' Δ' ρv ρc hv hc
      simpa only [List.map_nil] using (FieldsTy.nil (sig := $sg) (Γ := Γ') (Δ := Δ'))
    · intro Γ Δ c r cs rs tag hh ht ihh iht Γ' Δ' ρv ρc hv hc
      simpa only [List.map_cons] using FieldsTy.cons (ihh ρv ρc hv hc) (iht ρv ρc hv hc)
    · intro Γ Δ t r Γ' Δ' ρv ρc hv hc
      simpa only [List.map_nil] using (CasesTy.nil (sig := $sg) (Γ := Γ') (Δ := Δ') (t := t) (r := r))
    · intro pat t Γ Δ b r bs hp hb ht ihb iht Γ' Δ' ρv ρc hv hc
      simp only [List.map_cons]
      apply CasesTy.cons hp
      · have hbody := ihb _ _ (upVal_typed hv (pat.bindings t) []) (upComp_typed hc (pat.bindings t) [])
        simpa only [bindings_length, List.nil_append, List.length_nil] using hbody
      · exact iht ρv ρc hv hc))

theorem subst_val {sig Γ Δ v t} (h : ValTy sig Γ Δ v t)
    {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp)
    (hv : ∀ i t, Γ[i]? = some t → ValTy sig Γ' Δ' (ρv i) t)
    (hc : ∀ i r, Δ[i]? = some r → CompTy sig Γ' Δ' (ρc i) r) :
    ValTy sig Γ' Δ' (v.subst ρv ρc) t := by
  prove_subst ValTy.rec sig h ρv ρc hv hc

theorem subst_comp {sig Γ Δ c r} (h : CompTy sig Γ Δ c r)
    {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp)
    (hv : ∀ i t, Γ[i]? = some t → ValTy sig Γ' Δ' (ρv i) t)
    (hc : ∀ i r, Δ[i]? = some r → CompTy sig Γ' Δ' (ρc i) r) :
    CompTy sig Γ' Δ' (c.subst ρv ρc) r := by
  prove_subst CompTy.rec sig h ρv ρc hv hc

theorem subst_vals {sig Γ Δ vs ts} (h : ValsTy sig Γ Δ vs ts)
    {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp)
    (hv : ∀ i t, Γ[i]? = some t → ValTy sig Γ' Δ' (ρv i) t)
    (hc : ∀ i r, Δ[i]? = some r → CompTy sig Γ' Δ' (ρc i) r) :
    ValsTy sig Γ' Δ' (vs.map (Val.subst ρv ρc)) ts := by
  prove_subst ValsTy.rec sig h ρv ρc hv hc

theorem subst_comps {sig Γ Δ cs rs} (h : CompsTy sig Γ Δ cs rs)
    {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp)
    (hv : ∀ i t, Γ[i]? = some t → ValTy sig Γ' Δ' (ρv i) t)
    (hc : ∀ i r, Δ[i]? = some r → CompTy sig Γ' Δ' (ρc i) r) :
    CompsTy sig Γ' Δ' (cs.map (Comp.subst ρv ρc)) rs := by
  prove_subst CompsTy.rec sig h ρv ρc hv hc

theorem subst_fields {sig Γ Δ fs ts} (h : FieldsTy sig Γ Δ fs ts)
    {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp)
    (hv : ∀ i t, Γ[i]? = some t → ValTy sig Γ' Δ' (ρv i) t)
    (hc : ∀ i r, Δ[i]? = some r → CompTy sig Γ' Δ' (ρc i) r) :
    FieldsTy sig Γ' Δ' (fs.map (fun f => (f.1, f.2.subst ρv ρc))) ts := by
  prove_subst FieldsTy.rec sig h ρv ρc hv hc

theorem subst_cases {sig Γ Δ bs r u} (h : CasesTy sig Γ Δ u bs r)
    {Γ' Δ'} (ρv : Nat → Val) (ρc : Nat → Comp)
    (hv : ∀ i t, Γ[i]? = some t → ValTy sig Γ' Δ' (ρv i) t)
    (hc : ∀ i r, Δ[i]? = some r → CompTy sig Γ' Δ' (ρc i) r) :
    CasesTy sig Γ' Δ' u (bs.map (fun pb => (pb.1, pb.2.subst (upVal pb.1.arity 0 ρv) (upComp pb.1.arity 0 ρc)))) r := by
  prove_subst CasesTy.rec sig h ρv ρc hv hc

theorem shape_mu_inv {T v} (h : Shape T v) :
    ∀ x t, OnlyMu x t T → ∃ w, v = .roll w ∧ Shape (t.subst x (.mu x t)) w := by
  induction h using Shape.rec (motive_2 := fun _ _ _ => True)
  all_goals try trivial
  case roll wf hh ih =>
    intro x t hm
    rcases hm with ⟨rfl, rfl⟩
    exact ⟨_, rfl, hh⟩
  case sub hh hs ih =>
    intro x t hm
    exact ih x t (subV_onlyMu hs x t hm)
  all_goals (intro x t hm; cases hm)

theorem normalize_val {sig Γ Δ v t} (h : ValTy sig Γ Δ v t) :
    Γ = [] → Δ = [] → ∃ w, ValueEval v w ∧ ValTy sig [] [] w t ∧ Shape t w := by
  refine ValTy.rec
      (motive_1 := fun Γ Δ v t _ => Γ = [] → Δ = [] →
        ∃ w, ValueEval v w ∧ ValTy sig [] [] w t ∧ Shape t w)
      (motive_2 := fun _ _ _ _ _ => True)
      (motive_3 := fun Γ Δ vs ts _ => Γ = [] → Δ = [] →
        ∃ ws, ValuesEval vs ws ∧ ValsTy sig [] [] ws ts ∧ Shapes ts ws)
      (motive_4 := fun _ _ _ _ _ => True)
      (motive_5 := fun _ _ _ _ _ => True)
      (motive_6 := fun _ _ _ _ _ _ => True)
      ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  · intro Γ i t Δ hi hg hd
    subst hg
    simp at hi
  · intros
    exact ⟨_, .tag, .tag, .tag⟩
  · intro Γ Δ vs ts hh ih hg hd
    obtain ⟨ws, he, ht, hs⟩ := ih hg hd
    exact ⟨_, .tuple he, .tuple ht, .tuple hs⟩
  · intro Γ Δ c r hh ih hg hd
    subst hg; subst hd
    exact ⟨_, .thunk, .thunk hh, .thunk⟩
  · intro x t Γ Δ v wf hh ih hg hd
    obtain ⟨w, he, ht, hs⟩ := ih hg hd
    exact ⟨_, .roll he, .roll wf ht, .roll wf hs⟩
  · intro Γ Δ v x t hh wf ih hg hd
    obtain ⟨w, he, ht, hs⟩ := ih hg hd
    obtain ⟨payload, rfl, hp⟩ := shape_mu_inv hs _ _ ⟨rfl, rfl⟩
    exact ⟨_, .unroll he, val_roll_inv ht _ _ _ rfl ⟨rfl, rfl⟩, hp⟩
  · intro Γ Δ v t u hh hs wf ih hg hd
    obtain ⟨w, he, ht, hshape⟩ := ih hg hd
    exact ⟨w, he, .sub ht hs wf, .sub hshape hs⟩
  · intro Γ Δ hg hd
    exact ⟨[], .nil, .nil, .nil⟩
  · intro Γ Δ v t vs ts hh ht ihh iht hg hd
    obtain ⟨w, he, ht, hs⟩ := ihh hg hd
    obtain ⟨ws, hes, hts, hss⟩ := iht hg hd
    exact ⟨w :: ws, .cons he hes, .cons ht hts, .cons hs hss⟩

theorem valueEval_deterministic {v w} (h : ValueEval v w) :
    ∀ w', ValueEval v w' → w' = w := by
  induction h using ValueEval.rec
      (motive_2 := fun vs ws _ => ∀ ws', ValuesEval vs ws' → ws' = ws)
  all_goals intros
  all_goals rename_i hh
  all_goals cases hh
  all_goals try simp_all
  all_goals grind

theorem valueEval_preservation {sig v w t} (h : ValTy sig [] [] v t)
    (he : ValueEval v w) : ValTy sig [] [] w t := by
  obtain ⟨w', he', ht, _⟩ := normalize_val h rfl rfl
  have eq := valueEval_deterministic he' w he
  simpa only [eq] using ht

theorem normalized_no_unroll {sig v t} (h : ValTy sig [] [] v t) :
    ∃ w, ValueEval v w ∧ ValTy sig [] [] w t ∧ ∀ u, w ≠ .unroll u := by
  obtain ⟨w, he, ht, hs⟩ := normalize_val h rfl rfl
  refine ⟨w, he, ht, ?_⟩
  clear he ht h
  induction hs using Shape.rec (motive_2 := fun _ _ _ => True)
  all_goals try (intros; exact True.intro)
  all_goals intros u eq
  all_goals try (solve | cases eq)
  all_goals grind

def HasKind (k : Nat) : VTy → Prop
  | .never => True
  | .union a b => HasKind k a ∧ HasKind k b
  | .thunk _ => k = 0
  | .mu .. => k = 1
  | .tuple _ => k = 2
  | .tag _ => k = 3
  | .var _ => False

theorem subV_kind {a b} (h : SubV a b) : ∀ k, HasKind k b → HasKind k a := by
  induction h using SubV.rec
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [HasKind]
  all_goals grind

theorem shape_thunk {t v} (h : Shape t v) : HasKind 0 t → ∃ c, v = .thunk c := by
  induction h using Shape.rec (motive_2 := fun _ _ _ => True)
  all_goals try trivial
  case sub hh hs ih => exact fun hk => ih (subV_kind hs 0 hk)
  all_goals simp_all [HasKind]

def TerminalKind : Comp → CTy → Prop
  | .ret _, r => r.kind = 0
  | .fn vs cs _, .fn ts rs _ => vs.length = ts.length ∧ cs.length = rs.length
  | .fn .., _ => False
  | .bundle _, r => r.kind = 2
  | _, _ => True

theorem subVs_length {as bs} (h : SubVs as bs) : as.length = bs.length := by
  induction h using SubVs.rec
    (motive_1 := fun _ _ _ => True)
    (motive_2 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals simp_all

theorem subCs_length {as bs} (h : SubCs as bs) : as.length = bs.length := by
  induction h using SubCs.rec
    (motive_1 := fun _ _ _ => True)
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals simp_all

theorem subC_fn_lengths {a b} (h : SubC a b) : ∀ vs cs r ts rs s,
    a = .fn vs cs r → b = .fn ts rs s → vs.length = ts.length ∧ cs.length = rs.length := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  case refl => intros; grind
  case trans a mid z hab hbc ihab ihbc =>
    intro vs cs r ts rs s ha hc
    subst ha; subst hc
    have hk := subC_kind hab
    cases mid <;> simp only [CTy.kind] at hk
    all_goals try contradiction
    obtain ⟨hv, hc⟩ := ihab _ _ _ _ _ _ rfl rfl
    obtain ⟨hv', hc'⟩ := ihbc _ _ _ _ _ _ rfl rfl
    exact ⟨hv.trans hv', hc.trans hc'⟩
  case fn hv hc hr ihv ihc ihr =>
    intros
    cases ‹CTy.fn _ _ _ = CTy.fn _ _ _›
    cases ‹CTy.fn _ _ _ = CTy.fn _ _ _›
    exact ⟨(subVs_length hv).symm, (subCs_length hc).symm⟩
  all_goals intros; contradiction

theorem terminalKind_sub {c a b} (h : SubC a b) (hk : TerminalKind c a) : TerminalKind c b := by
  cases c <;> try exact True.intro
  case ret v => exact (subC_kind h).symm.trans hk
  case bundle fs => exact (subC_kind h).symm.trans hk
  case fn vs cs body =>
    cases a <;> try contradiction
    rename_i av ac ar
    have he := subC_kind h
    cases b <;> simp only [CTy.kind] at he
    all_goals try contradiction
    obtain ⟨hv, hc⟩ := subC_fn_lengths h _ _ _ _ _ _ rfl rfl
    exact ⟨hk.1.trans hv, hk.2.trans hc⟩

theorem typed_terminalKind {sig Γ Δ c r} (h : CompTy sig Γ Δ c r) : TerminalKind c r := by
  induction h using CompTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try trivial
  case sub hh hs wf ih => exact terminalKind_sub hs ih
  all_goals simp [TerminalKind, CTy.kind]

theorem subFields_labels {as bs} (h : SubFields as bs) : as.map Prod.fst = bs.map Prod.fst := by
  induction h using SubFields.rec
    (motive_1 := fun _ _ _ => True)
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
  all_goals simp_all

theorem subC_bundle_labels {a b} (h : SubC a b) : ∀ fs gs,
    a = .bundle fs → b = .bundle gs → fs.map Prod.fst = gs.map Prod.fst := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  case refl => intros; grind
  case trans a mid z hab hbc ihab ihbc =>
    intro fs gs ha hc
    subst ha; subst hc
    have hk := subC_kind hab
    cases mid <;> simp only [CTy.kind] at hk
    all_goals try contradiction
    exact (ihab _ _ rfl rfl).trans (ihbc _ _ rfl rfl)
  case bundle hh ih =>
    intros; cases ‹CTy.bundle _ = CTy.bundle _›; cases ‹CTy.bundle _ = CTy.bundle _›
    exact subFields_labels hh
  all_goals intros; contradiction

theorem fields_labels {sig Γ Δ fs ts} (h : FieldsTy sig Γ Δ fs ts) :
    fs.map Prod.fst = ts.map Prod.fst := by
  induction h using FieldsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals simp_all

def BundleLabels : Comp → CTy → Prop
  | .bundle fs, .bundle ts => fs.map Prod.fst = ts.map Prod.fst
  | .bundle _, _ => False
  | _, _ => True

theorem bundleLabels_sub {c a b} (h : SubC a b) (hk : BundleLabels c a) : BundleLabels c b := by
  cases c <;> try exact True.intro
  case bundle fs =>
    cases a <;> try contradiction
    have he := subC_kind h
    cases b <;> simp only [CTy.kind] at he
    all_goals try contradiction
    exact hk.trans (subC_bundle_labels h _ _ rfl rfl)

theorem typed_bundleLabels {sig Γ Δ c r} (h : CompTy sig Γ Δ c r) : BundleLabels c r := by
  induction h using CompTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try trivial
  case bundle hh hn ih => exact fields_labels hh
  case sub hh hs wf ih => exact bundleLabels_sub hs ih
  all_goals intros; exact True.intro

theorem vals_length {sig Γ Δ vs ts} (h : ValsTy sig Γ Δ vs ts) : vs.length = ts.length := by
  induction h using ValsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals simp_all

theorem comps_length {sig Γ Δ cs rs} (h : CompsTy sig Γ Δ cs rs) : cs.length = rs.length := by
  induction h using CompsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals simp_all

theorem cases_pattern {sig Γ Δ t bs r} (h : CasesTy sig Γ Δ t bs r) :
    ∀ pat body, (pat, body) ∈ bs → CasePattern pat := by
  induction h using CasesTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  all_goals simp_all only [List.mem_cons, List.not_mem_nil, Prod.mk.injEq]
  all_goals grind

theorem first_matching_case {bs : List (Pat × Comp)} {v : Val}
    (h : ∃ pat body captures, (pat, body) ∈ bs ∧ Matches pat v captures) :
    ∃ pre pat body post captures, bs = pre ++ (pat, body) :: post ∧
      (∀ p c, (p, c) ∈ pre → ¬ ∃ caps, Matches p v caps) ∧ Matches pat v captures := by
  classical
  induction bs with
  | nil => simp at h
  | cons head tail ih =>
    rcases head with ⟨pat, body⟩
    by_cases hm : ∃ captures, Matches pat v captures
    · obtain ⟨captures, hmatch⟩ := hm
      exact ⟨[], pat, body, tail, captures, rfl, by simp, hmatch⟩
    · have htail : ∃ p b caps, (p, b) ∈ tail ∧ Matches p v caps := by
        obtain ⟨p, b, caps, hmem, hmatch⟩ := h
        rcases List.mem_cons.mp hmem with heq | hmem
        · cases heq
          exact False.elim (hm ⟨caps, hmatch⟩)
        · exact ⟨p, b, caps, hmem, hmatch⟩
      obtain ⟨pre, p, b, post, caps, heq, hpre, hmatch⟩ := ih htail
      refine ⟨(pat, body) :: pre, p, b, post, caps, ?_, ?_, hmatch⟩
      · simp only [List.cons_append, heq]
      · intro p c hmem hmatches
        rcases List.mem_cons.mp hmem with heq | hmem
        · cases heq
          exact hm hmatches
        · exact hpre p c hmem hmatches

theorem progress_general {p : Program} (_hp : p.WellTyped) {Γ Δ c r}
    (h : CompTy p.signature Γ Δ c r) :
    Γ = [] → Δ = [] → Terminal c ∨ ∃ c', Step p c c' := by
  induction h using CompTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case var hi =>
    intro hg hd
    subst hd
    simp at hi
  case ret => intros; exact .inl .ret
  case fn => intros; exact .inl .fn
  case bundle => intros; exact .inl .bundle
  case letE hh hb ih ihb =>
    intro hg hd
    rcases ih hg hd with ht | ⟨c', hs⟩
    · have hk := typed_terminalKind hh
      cases ht <;> simp_all [TerminalKind, CTy.kind]
      exact .inr ⟨_, .letReturn⟩
    · exact .inr ⟨_, .letFrame hs⟩
  case force Γ Δ v r hv ih =>
    intro hg hd
    subst hg; subst hd
    obtain ⟨w, he, ht, hs⟩ := normalize_val hv rfl rfl
    obtain ⟨body, rfl⟩ := shape_thunk hs rfl
    by_cases eq : v = Val.thunk body
    · subst eq
      exact .inr ⟨_, .forceThunk⟩
    · exact .inr ⟨_, .forceValue he eq⟩
  case app hf hv hc ihf ihv ihc =>
    intro hg hd
    rcases ihf hg hd with ht | ⟨f', hs⟩
    · have hk := typed_terminalKind hf
      cases ht <;> simp_all [TerminalKind, CTy.kind]
      exact .inr ⟨_, .beta ((vals_length hv).trans hk.1.symm) ((comps_length hc).trans hk.2.symm)⟩
    · exact .inr ⟨_, .appFrame hs⟩
  case global hm =>
    intro hg hd
    obtain ⟨d, hd, eq⟩ := List.mem_map.mp hm
    cases eq
    exact .inr ⟨_, .global hd⟩
  case bundleApp Γ Δ target ts tag r hh hm ih =>
    intro hg hd
    rcases ih hg hd with ht | ⟨c', hs⟩
    · have hk := typed_terminalKind hh
      have hl := typed_bundleLabels hh
      cases ht <;> simp_all [TerminalKind, CTy.kind, BundleLabels]
      have hm' : tag ∈ ts.map Prod.fst := List.mem_map.mpr ⟨_, hm, rfl⟩
      rw [← hl] at hm'
      obtain ⟨⟨tag, body⟩, hm'', heq⟩ := List.mem_map.mp hm'
      cases heq
      exact .inr ⟨_, .bundleApp hm''⟩
    · exact .inr ⟨_, .bundleFrame hs⟩
  case matchE Γ Δ v t bs r hv he hc ihv ihc =>
    intro hg hd
    subst hg; subst hd
    obtain ⟨w, heval, ht, hs⟩ := normalize_val hv rfl rfl
    by_cases eq : v = w
    · subst eq
      obtain ⟨pre, pat, body, post, captures, hcases, hpre, hmatches⟩ :=
        first_matching_case (he v hs)
      have hm : (pat, body) ∈ bs := by rw [hcases]; simp
      have hpat := cases_pattern hc pat body hm
      exact .inr ⟨_, .matchCase heval hcases hpre hpat hmatches⟩
    · exact .inr ⟨_, .matchValue heval eq⟩
  case dup => intros; exact .inr ⟨_, .dup⟩
  case drop => intros; exact .inr ⟨_, .drop⟩
  case sub hh hs wf ih => exact ih

macro "prove_wf_weaken" rec:ident hh:ident : tactic => `(tactic|
  (
    refine $rec
      (motive_1 := fun Γ t _ => ∀ Θ, (∀ x ∈ Γ, x ∈ Θ) → VWF Θ t)
      (motive_2 := fun Γ r _ => ∀ Θ, (∀ x ∈ Γ, x ∈ Θ) → CWF Θ r)
      ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh
    · intros; exact .tag
    · intro ts Γ hh ih Θ hm
      exact .tuple (fun t ht => ih t ht Θ hm)
    · intro Γ a b ha hb iha ihb Θ hm
      exact .union (iha Θ hm) (ihb Θ hm)
    · intros; exact .never
    · intro Γ x hx Θ hm
      exact .var (hm x hx)
    · intro x Γ t hh ih Θ hm
      apply VWF.mu (ih (x :: Θ) ?_)
      intro y hy
      simp only [List.mem_cons] at hy
      rcases hy with hy | hy
      · simp_all
      · exact List.mem_cons_of_mem x (hm y hy)
    · intro Γ r hh ih Θ hm
      exact .thunk (ih Θ hm)
    · intro Γ t hh ih Θ hm
      exact .ret (ih Θ hm)
    · intro vs Γ cs r hv hc hr ihv ihc ihr Θ hm
      exact .fn (fun t ht => ihv t ht Θ hm) (fun r hr => ihc r hr Θ hm) (ihr Θ hm)
    · intro fs Γ hh hn ih Θ hm
      exact .bundle (fun f hf => ih f hf Θ hm) hn))

theorem wfV_weaken {Γ t} (h : VWF Γ t) : ∀ Θ, (∀ x ∈ Γ, x ∈ Θ) → VWF Θ t := by
  prove_wf_weaken VWF.rec h

theorem wfC_weaken {Γ r} (h : CWF Γ r) : ∀ Θ, (∀ x ∈ Γ, x ∈ Θ) → CWF Θ r := by
  prove_wf_weaken CWF.rec h

theorem wfV_subst {Γ t} (h : VWF Γ t) : ∀ x replacement, VWF [] replacement →
    ∀ Θ, (∀ y ∈ Γ, y = x ∨ y ∈ Θ) → VWF Θ (t.subst x replacement) := by
  refine VWF.rec
    (motive_1 := fun Γ t _ => ∀ x replacement, VWF [] replacement →
      ∀ Θ, (∀ y ∈ Γ, y = x ∨ y ∈ Θ) → VWF Θ (t.subst x replacement))
    (motive_2 := fun Γ r _ => ∀ x replacement, VWF [] replacement →
      ∀ Θ, (∀ y ∈ Γ, y = x ∨ y ∈ Θ) → CWF Θ (r.subst x replacement))
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  · intros; simpa only [VTy.subst] using VWF.tag
  · intro ts Γ hh ih x replacement hw Θ hm
    simp only [VTy.subst]
    apply VWF.tuple
    intro t ht
    obtain ⟨t, ht0, rfl⟩ := List.mem_map.mp ht
    exact ih t ht0 x replacement hw Θ hm
  · intro Γ a b ha hb iha ihb x replacement hw Θ hm
    simpa only [VTy.subst] using VWF.union (iha x replacement hw Θ hm) (ihb x replacement hw Θ hm)
  · intros; simpa only [VTy.subst] using VWF.never
  · intro Γ y hy x replacement hw Θ hm
    simp only [VTy.subst]
    split
    · exact wfV_weaken hw Θ (by simp)
    · exact .var ((hm _ hy).resolve_left (Ne.symm (by assumption)))
  · intro y Γ t hh ih x replacement hw Θ hm
    simp only [VTy.subst]
    split
    · rename_i eq
      subst eq
      exact .mu (wfV_weaken hh _ (by intro z hz; simp only [List.mem_cons] at hz; rcases hz with hz | hz; simp_all; rcases hm z hz with h | h <;> simp_all))
    · apply VWF.mu (ih x replacement hw (y :: Θ) ?_)
      intro z hz
      simp only [List.mem_cons] at hz; rcases hz with hz | hz
      · exact .inr (by simp_all)
      · rcases hm z hz with h | h
        · exact .inl h
        · exact .inr (List.mem_cons_of_mem y h)
  · intro Γ r hh ih x replacement hw Θ hm
    simpa only [VTy.subst] using VWF.thunk (ih x replacement hw Θ hm)
  · intro Γ t hh ih x replacement hw Θ hm
    simpa only [CTy.subst] using CWF.ret (ih x replacement hw Θ hm)
  · intro vs Γ cs r hv hc hr ihv ihc ihr x replacement hw Θ hm
    simp only [CTy.subst]
    apply CWF.fn
    · intro t ht
      obtain ⟨t, ht0, rfl⟩ := List.mem_map.mp ht
      exact ihv t ht0 x replacement hw Θ hm
    · intro r hr
      obtain ⟨r, hr0, rfl⟩ := List.mem_map.mp hr
      exact ihc r hr0 x replacement hw Θ hm
    · exact ihr x replacement hw Θ hm
  · intro fs Γ hh hn ih x replacement hw Θ hm
    simp only [CTy.subst]
    apply CWF.bundle
    · intro f hf
      obtain ⟨f, hf0, rfl⟩ := List.mem_map.mp hf
      exact ih f hf0 x replacement hw Θ hm
    · simpa only [List.map_map, Function.comp_def] using hn

theorem wf_unfold {x t} (h : VWF [] (.mu x t)) : VWF [] (t.subst x (.mu x t)) := by
  have orig := h
  cases h with
  | mu hb => exact wfV_subst hb _ _ orig [] (by simp)

theorem wf_field {Γ t} (h : VWF Γ t) : ∀ i, VWF Γ (t.field i) := by
  induction h using VWF.rec (motive_2 := fun _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case tuple ts Γ hh ih =>
    intro i
    simp only [VTy.field]
    cases he : ts[i]? with
    | none => exact .never
    | some t => exact hh t (List.mem_of_getElem? he)
  case union ha hb iha ihb => exact fun i => .union (iha i) (ihb i)
  all_goals intros; exact VWF.never

theorem subVs_field {as bs} (h : SubVs as bs) :
    ∀ i : Nat, SubV ((as[i]?).getD .never) ((bs[i]?).getD .never) := by
  induction h using SubVs.rec
    (motive_1 := fun _ _ _ => True)
    (motive_2 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => intro i; simp; exact .refl
  case cons hh ht ihh iht =>
    intro i
    cases i with
    | zero => simpa using hh
    | succ i => simpa using iht i

theorem subV_field {a b} (h : SubV a b) : ∀ i, SubV (a.field i) (b.field i) := by
  induction h using SubV.rec
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case refl => intro i; exact .refl
  case trans ha hb iha ihb => intro i; exact .trans (iha i) (ihb i)
  case never => intro i; exact .never
  case unionLeft => intro i; exact .unionLeft
  case unionRight => intro i; exact .unionRight
  case unionElim ha hb iha ihb => intro i; exact .unionElim (iha i) (ihb i)
  case tuple hh ih => exact subVs_field hh
  case thunk => intro i; exact .refl

theorem vals_lookup {sig Γ Δ vs ts} (h : ValsTy sig Γ Δ vs ts) :
    ∀ (i : Nat) v, vs[i]? = some v → ∃ t, ts[i]? = some t ∧ ValTy sig Γ Δ v t := by
  induction h using ValsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => simp
  case cons hh ht ihh iht =>
    intro i v hi
    cases i with
    | zero => simp only [List.getElem?_cons_zero, Option.some.injEq] at hi; subst hi; exact ⟨_, rfl, hh⟩
    | succ i => simpa only [List.getElem?_cons_succ] using iht i v hi

theorem tuple_field_typed {sig Γ Δ v t} (h : ValTy sig Γ Δ v t) :
    ∀ vs i w, v = .tuple vs → vs[i]? = some w → ValTy sig Γ Δ w (t.field i) := by
  induction h using ValTy.rec
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case tuple hh ih =>
    intro vs i w eq hi
    cases eq
    obtain ⟨t, ht, hv⟩ := vals_lookup hh i w hi
    simpa only [VTy.field, ht, Option.getD_some] using hv
  case sub hh hs wf ih =>
    intro vs i w eq hi
    exact .sub (ih vs i w eq hi) (subV_field hs i) (wf_field wf i)
  all_goals intros vs i w eq hi; cases eq

theorem vals_append {sig Γ Δ as bs ts us} (ha : ValsTy sig Γ Δ as ts)
    (hb : ValsTy sig Γ Δ bs us) : ValsTy sig Γ Δ (as ++ bs) (ts ++ us) := by
  induction ha using ValsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => exact hb
  case cons hh ht ihh iht => exact .cons hh (iht hb)

theorem matches_typed {sig Γ Δ p v captures} (h : Matches p v captures) :
    ∀ t, ValTy sig Γ Δ v t → ValsTy sig Γ Δ captures (p.bindings t) := by
  refine Matches.rec
    (motive_1 := fun p v captures _ => ∀ t, ValTy sig Γ Δ v t → ValsTy sig Γ Δ captures (p.bindings t))
    (motive_2 := fun ps vs captures _ => ∀ t i,
      (∀ (j : Nat) v, vs[j]? = some v → ValTy sig Γ Δ v (t.field (i + j))) →
      ValsTy sig Γ Δ captures (patternBindings ps t i))
    ?_ ?_ ?_ ?_ ?_ h
  · intros; exact .nil
  · intro v t hv
    exact .cons hv .nil
  · intro ps vs captures hh ih t ht
    exact ih t 0 (by intro j v hj; simpa only [Nat.zero_add] using tuple_field_typed ht vs j v rfl hj)
  · intros; exact .nil
  · intro p v xs ps vs ys hh ht ihh iht t i hall
    apply vals_append
    · exact ihh _ (by simpa only [Nat.add_zero] using hall 0 v rfl)
    · apply iht t (i + 1)
      intro j v hj
      have hv := hall (j + 1) v hj
      simpa only [Nat.add_assoc, Nat.add_comm 1 j] using hv

theorem vals_args {sig Γ Δ vs ts} (h : ValsTy sig Γ Δ vs ts) :
    ∀ (i : Nat) t, ts[i]? = some t → ValTy sig Γ Δ (valueArgs vs i) t := by
  induction h using ValsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => simp
  case cons hh ht ihh iht =>
    intro i t hi
    cases i with
    | zero => simp only [List.getElem?_cons_zero, Option.some.injEq] at hi; subst hi; exact hh
    | succ i =>
      simpa only [valueArgs, List.getElem?_cons_succ, List.length_cons, Nat.add_sub_add_right] using iht i t hi

theorem comps_args {sig Γ Δ cs rs} (h : CompsTy sig Γ Δ cs rs) :
    ∀ (i : Nat) r, rs[i]? = some r → CompTy sig Γ Δ (compArgs cs i) r := by
  induction h using CompsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => simp
  case cons hh ht ihh iht =>
    intro i r hi
    cases i with
    | zero => simp only [List.getElem?_cons_zero, Option.some.injEq] at hi; subst hi; exact hh
    | succ i =>
      simpa only [compArgs, List.getElem?_cons_succ, List.length_cons, Nat.add_sub_add_right] using iht i r hi

theorem instantiate_typed {sig ts rs b r vs cs}
    (hb : CompTy sig ts rs b r) (hv : ValsTy sig [] [] vs ts) (hc : CompsTy sig [] [] cs rs) :
    CompTy sig [] [] (instantiate b vs cs) r := by
  exact subst_comp hb _ _ (vals_args hv) (comps_args hc)

theorem subVs_refl (ts : List VTy) : SubVs ts ts := by
  induction ts with
  | nil => exact .nil
  | cons t ts ih => exact .cons .refl ih

theorem subCs_refl (rs : List CTy) : SubCs rs rs := by
  induction rs with
  | nil => exact .nil
  | cons r rs ih => exact .cons .refl ih

theorem subFields_refl (fs : List (String × CTy)) : SubFields fs fs := by
  induction fs with
  | nil => exact .nil
  | cons f fs ih => exact .cons .refl ih

theorem subVs_trans {as bs} (h : SubVs as bs) : ∀ {cs}, SubVs bs cs → SubVs as cs := by
  induction h using SubVs.rec
    (motive_1 := fun _ _ _ => True)
    (motive_2 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => intro cs hh; cases hh; exact .nil
  case cons hh ht ihh iht =>
    intro cs hs
    cases hs with
    | cons h ht => exact .cons (.trans hh h) (iht ht)

theorem subCs_trans {as bs} (h : SubCs as bs) : ∀ {cs}, SubCs bs cs → SubCs as cs := by
  induction h using SubCs.rec
    (motive_1 := fun _ _ _ => True)
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => intro cs hh; cases hh; exact .nil
  case cons hh ht ihh iht =>
    intro cs hs
    cases hs with
    | cons h ht => exact .cons (.trans hh h) (iht ht)

theorem subFields_trans {as bs} (h : SubFields as bs) : ∀ {cs}, SubFields bs cs → SubFields as cs := by
  refine SubFields.rec
    (motive_1 := fun _ _ _ => True)
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun as bs _ => ∀ {cs}, SubFields bs cs → SubFields as cs)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  · intro cs hh; cases hh; exact .nil
  · intro a b as bs tag hh ht ihh iht cs hs
    cases hs with
    | cons h ht => exact .cons (.trans hh h) (iht ht)

def CRel : CTy → CTy → Prop
  | .ret a, .ret b => SubV a b
  | .fn vs cs r, .fn ts rs s => SubVs ts vs ∧ SubCs rs cs ∧ SubC r s
  | .bundle fs, .bundle gs => SubFields fs gs
  | _, _ => False

theorem cRel_refl (r : CTy) : CRel r r := by
  cases r with
  | ret t => exact .refl
  | fn vs cs r => exact ⟨subVs_refl vs, subCs_refl cs, .refl⟩
  | bundle fs => exact subFields_refl fs

theorem cRel_trans {a b c} (hab : CRel a b) (hbc : CRel b c) : CRel a c := by
  cases a <;> cases b <;> cases c <;> simp only [CRel] at *
  all_goals try contradiction
  · exact .trans hab hbc
  · exact ⟨subVs_trans hbc.1 hab.1, subCs_trans hbc.2.1 hab.2.1, .trans hab.2.2 hbc.2.2⟩
  · exact subFields_trans hab hbc

theorem subC_inv {a b} (h : SubC a b) : CRel a b := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case refl => exact cRel_refl _
  case trans ha hb iha ihb => exact cRel_trans iha ihb
  case ret hh ih => exact hh
  case fn hv hc hr ihv ihc ihr => exact ⟨hv, hc, hr⟩
  case bundle hh ih => exact hh

def ThunkBound (r : CTy) : VTy → Prop
  | .never => True
  | .union a b => ThunkBound r a ∧ ThunkBound r b
  | .thunk s => SubC s r
  | _ => False

theorem subV_thunkBound {a b} (h : SubV a b) : ∀ r, ThunkBound r b → ThunkBound r a := by
  induction h using SubV.rec
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  case thunk hh ih => exact fun r hr => .trans hh hr
  all_goals simp_all [ThunkBound]
  all_goals grind

theorem subV_thunk_inv {a b} (h : SubV (.thunk a) (.thunk b)) : SubC a b :=
  subV_thunkBound h b SubC.refl

theorem ret_inv {sig Γ Δ c r} (h : CompTy sig Γ Δ c r) :
    ∀ v t, c = .ret v → r = .ret t → ValTy sig Γ Δ v t := by
  induction h using CompTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case ret hv ih => intros; grind
  case sub Γ Δ c r s hh hs wf ih =>
    intro v t eqc eqr
    subst eqr
    cases wf with
    | ret wt =>
      have hi := subC_inv hs
      cases r <;> simp only [CRel] at hi
      all_goals try contradiction
      exact .sub (ih v _ eqc rfl) hi wt
  all_goals intros v t eqc eqr; cases eqc


theorem thunk_origin {sig Γ Δ v t} (h : ValTy sig Γ Δ v t) :
    ∀ c, v = .thunk c → ∃ r, CompTy sig Γ Δ c r ∧ SubV (.thunk r) t ∧
      (t = .thunk r ∨ VWF [] t) := by
  induction h using ValTy.rec
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case thunk hh ih => intro c eq; cases eq; exact ⟨_, hh, .refl, .inl rfl⟩
  case sub hh hs wf ih =>
    intro c eq
    obtain ⟨r, hr, hsub, _⟩ := ih c eq
    exact ⟨r, hr, .trans hsub hs, .inr wf⟩
  all_goals intros c eq; cases eq

theorem thunk_inv {sig Γ Δ c r} (h : ValTy sig Γ Δ (.thunk c) (.thunk r)) :
    CompTy sig Γ Δ c r := by
  obtain ⟨s, ht, hs, hw⟩ := thunk_origin h c rfl
  rcases hw with hw | hw
  · cases hw; exact ht
  · cases hw with
    | thunk wr => exact .sub ht (subV_thunk_inv hs) wr

theorem fn_origin {sig Γ Δ c r} (h : CompTy sig Γ Δ c r) :
    ∀ vs cs b, c = .fn vs cs b → ∃ s,
      (∀ t ∈ vs, VWF [] t) ∧ (∀ r ∈ cs, CWF [] r) ∧
      CompTy sig (vs ++ Γ) (cs ++ Δ) b s ∧ SubC (.fn vs cs s) r ∧ CWF [] r := by
  induction h using CompTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case fn wv wc wr hb ih =>
    intro vs cs b eq
    cases eq
    exact ⟨_, wv, wc, hb, .refl, .fn wv wc wr⟩
  case sub hh hs wf ih =>
    intro vs cs b eq
    obtain ⟨s, wv, wc, hb, hsub, _⟩ := ih vs cs b eq
    exact ⟨s, wv, wc, hb, .trans hsub hs, wf⟩
  all_goals intros vs cs b eq; cases eq

theorem bundle_origin {sig Γ Δ c r} (h : CompTy sig Γ Δ c r) :
    ∀ fs, c = .bundle fs → ∃ ts, FieldsTy sig Γ Δ fs ts ∧
      (fs.map Prod.fst).Nodup ∧ SubC (.bundle ts) r ∧ (r = .bundle ts ∨ CWF [] r) := by
  induction h using CompTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case bundle hh hn ih => intro fs eq; cases eq; exact ⟨_, hh, hn, .refl, .inl rfl⟩
  case sub hh hs wf ih =>
    intro fs eq
    obtain ⟨ts, ht, hn, hsub, _⟩ := ih fs eq
    exact ⟨ts, ht, hn, .trans hsub hs, .inr wf⟩
  all_goals intros fs eq; cases eq

theorem vals_sub {sig Γ Δ vs ts} (h : ValsTy sig Γ Δ vs ts) :
    ∀ us, SubVs ts us → (∀ t ∈ us, VWF [] t) → ValsTy sig Γ Δ vs us := by
  induction h using ValsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => intro us hs hw; cases hs; exact .nil
  case cons hh ht ihh iht =>
    intro us hs hw
    cases hs with
    | cons hs htail =>
      exact .cons (.sub hh hs (hw _ (by simp))) (iht _ htail (fun t ht => hw t (by simp [ht])))

theorem comps_sub {sig Γ Δ cs rs} (h : CompsTy sig Γ Δ cs rs) :
    ∀ us, SubCs rs us → (∀ r ∈ us, CWF [] r) → CompsTy sig Γ Δ cs us := by
  induction h using CompsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => intro us hs hw; cases hs; exact .nil
  case cons hh ht ihh iht =>
    intro us hs hw
    cases hs with
    | cons hs htail =>
      exact .cons (.sub hh hs (hw _ (by simp))) (iht _ htail (fun t ht => hw t (by simp [ht])))

theorem fields_sub {sig Γ Δ fs ts} (h : FieldsTy sig Γ Δ fs ts) :
    ∀ us, SubFields ts us → (∀ f ∈ us, CWF [] f.2) → FieldsTy sig Γ Δ fs us := by
  refine FieldsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun Γ Δ fs ts _ => ∀ us, SubFields ts us → (∀ f ∈ us, CWF [] f.2) → FieldsTy sig Γ Δ fs us)
    (motive_6 := fun _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  · intro Γ Δ us hs hw; cases hs; exact .nil
  · intro Γ Δ c r cs rs tag hh ht ihh iht us hs hw
    cases hs with
    | cons hs htail =>
      exact .cons (.sub hh hs (hw (tag, _) (by simp))) (iht _ htail (fun t ht => hw t (by simp [ht])))

theorem bundle_inv {sig Γ Δ fs ts} (h : CompTy sig Γ Δ (.bundle fs) (.bundle ts)) :
    FieldsTy sig Γ Δ fs ts ∧ (fs.map Prod.fst).Nodup := by
  obtain ⟨us, ht, hn, hs, hw⟩ := bundle_origin h fs rfl
  refine ⟨?_, hn⟩
  rcases hw with hw | hw
  · cases hw; exact ht
  · cases hw with
    | bundle wf wn => exact fields_sub ht ts (subC_inv hs) wf

theorem pair_unique {α β : Type} {fs : List (α × β)} (hn : (fs.map Prod.fst).Nodup)
    {tag a b} (ha : (tag, a) ∈ fs) (hb : (tag, b) ∈ fs) : a = b := by
  induction fs with
  | nil => simp at ha
  | cons f fs ih =>
    simp only [List.map_cons, List.nodup_cons] at hn
    simp only [List.mem_cons] at ha hb
    rcases ha with ha | ha <;> rcases hb with hb | hb
    · cases f; simp_all
    · have hm : tag ∈ fs.map Prod.fst := List.mem_map.mpr ⟨(tag, b), hb, rfl⟩
      exact False.elim (hn.1 (by simpa only [← ha] using hm))
    · have hm : tag ∈ fs.map Prod.fst := List.mem_map.mpr ⟨(tag, a), ha, rfl⟩
      exact False.elim (hn.1 (by simpa only [← hb] using hm))
    · exact ih hn.2 ha hb

theorem fields_member {sig Γ Δ fs ts} (h : FieldsTy sig Γ Δ fs ts) :
    ∀ tag c, (tag, c) ∈ fs → ∃ r, (tag, r) ∈ ts ∧ CompTy sig Γ Δ c r := by
  induction h using FieldsTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => intros; contradiction
  case cons tag0 hh ht ihh =>
    intro iht tag c hm
    simp only [List.mem_cons, Prod.mk.injEq] at hm
    rcases hm with ⟨rfl, rfl⟩ | hm
    · exact ⟨_, by simp, hh⟩
    · obtain ⟨r, hr, hc⟩ := iht tag c hm
      exact ⟨r, List.mem_cons_of_mem _ hr, hc⟩

theorem cases_member {sig Γ Δ t bs r} (h : CasesTy sig Γ Δ t bs r) :
    ∀ pat body, (pat, body) ∈ bs → CompTy sig (pat.bindings t ++ Γ) Δ body r := by
  induction h using CasesTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case nil => intros; contradiction
  case cons r0 bs0 hp hb ht =>
    intro ihb iht pat body hm
    simp only [List.mem_cons, Prod.mk.injEq] at hm
    rcases hm with ⟨rfl, rfl⟩ | hm
    · exact hb
    · exact iht pat body hm

theorem named_unique {α : Type} (key : α → String) {xs : List α}
    (hn : (xs.map key).Nodup) {a b} (ha : a ∈ xs) (hb : b ∈ xs) (he : key a = key b) : a = b := by
  induction xs with
  | nil => contradiction
  | cons x xs ih =>
    simp only [List.map_cons, List.nodup_cons] at hn
    simp only [List.mem_cons] at ha hb
    rcases ha with rfl | ha <;> rcases hb with rfl | hb
    · rfl
    · exact False.elim (hn.1 (by rw [he]; exact List.mem_map.mpr ⟨_, hb, rfl⟩))
    · exact False.elim (hn.1 (by rw [← he]; exact List.mem_map.mpr ⟨_, ha, rfl⟩))
    · exact ih hn.2 ha hb

theorem preservation_general {p : Program} (hp : p.WellTyped) {Γ Δ c r}
    (h : CompTy p.signature Γ Δ c r) :
    Γ = [] → Δ = [] → ∀ c', Step p c c' → CompTy p.signature [] [] c' r := by
  induction h using CompTy.rec
    (motive_1 := fun _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ => True)
  all_goals try (intros; exact True.intro)
  case var => intro hg hd c' hs; cases hs
  case ret => intro hg hd c' hs; cases hs
  case fn => intro hg hd c' hs; cases hs
  case bundle => intro hg hd c' hs; cases hs
  case letE hc hb ihc ihb =>
    intro hg hd c' hs
    subst hg; subst hd
    cases hs with
    | letReturn =>
      exact instantiate_typed hb (.cons (ret_inv hc _ _ rfl rfl) .nil) .nil
    | letFrame hs => exact .letE (ihc rfl rfl _ hs) hb
  case force hv ih =>
    intro hg hd c' hs
    subst hg; subst hd
    cases hs with
    | forceThunk => exact thunk_inv hv
    | forceValue he hn => exact .force (valueEval_preservation hv he)
  case app hf hv hc ihf ihv ihc =>
    intro hg hd c' hs
    subst hg; subst hd
    cases hs with
    | beta hlv hlc =>
      obtain ⟨s, wv, wc, hb, hsub, hw⟩ := fn_origin hf _ _ _ rfl
      obtain ⟨sv, sc, sr⟩ := subC_inv hsub
      cases hw with
      | fn _ _ wr =>
        have hbody := instantiate_typed (by simpa only [List.append_nil] using hb) (vals_sub hv _ sv wv) (comps_sub hc _ sc wc)
        exact .sub hbody sr wr
    | appFrame hs => exact .app (ihf rfl rfl _ hs) hv hc
  case global n r Γ Δ hm =>
    intro hg hd c' hs
    cases hs with
    | global hd =>
      obtain ⟨d, hd', he⟩ := List.mem_map.mp hm
      simp only [Prod.mk.injEq] at he
      have heq := named_unique Decl.name hp.1 hd' hd he.1
      subst heq
      rcases he with ⟨_, rfl⟩
      obtain ⟨wv, wc, wr, hb⟩ := hp.2 _ hd
      exact .fn wv wc wr (by simpa only [List.append_nil] using hb)
  case bundleApp ht hm ih =>
    intro hg hd c' hs
    subst hg; subst hd
    cases hs with
    | bundleApp hmember =>
      obtain ⟨hfields, hn⟩ := bundle_inv ht
      obtain ⟨s, hs, hc⟩ := fields_member hfields _ _ hmember
      have hnt := hn
      rw [fields_labels hfields] at hnt
      have he := pair_unique hnt hs hm
      subst he
      exact hc
    | bundleFrame hs => exact .bundleApp (ih rfl rfl _ hs) hm
  case matchE hv he hc ihv ihc =>
    intro hg hd c' hs
    subst hg; subst hd
    cases hs with
    | matchCase heval hcases hpre hp hmatch =>
      rename_i w pre pat body post captures
      have hm : (pat, body) ∈ pre ++ (pat, body) :: post :=
        List.mem_append_right pre List.mem_cons_self
      rw [← hcases] at hm
      have hbody := cases_member hc pat body hm
      exact instantiate_typed (by simpa only [List.append_nil] using hbody)
        (matches_typed hmatch _ (valueEval_preservation hv heval)) .nil
    | matchValue heval hn => exact .matchE (valueEval_preservation hv heval) he hc
  case dup hv hb ihv ihb =>
    intro hg hd c' hs
    subst hg; subst hd
    cases hs with
    | dup => exact instantiate_typed hb (.cons hv .nil) .nil
  case drop hv ih =>
    intro hg hd c' hs
    cases hs with
    | drop => exact .ret (.tuple .nil)
  case sub hc hs wf ih =>
    intro hg hd c' hstep
    exact .sub (ih hg hd c' hstep) hs wf

theorem preservation {p : Program} (hp : p.WellTyped) {c c' : Comp} {r : CTy}
    (h : CompTy p.signature [] [] c r) (hs : Step p c c') : CompTy p.signature [] [] c' r :=
  preservation_general hp h rfl rfl c' hs

theorem progress {p : Program} (hp : p.WellTyped) {c : Comp} {r : CTy}
    (h : CompTy p.signature [] [] c r) : Terminal c ∨ ∃ c', Step p c c' :=
  progress_general hp h rfl rfl

mutual
inductive View : VTy → Val → Prop where
  | tag : View (.tag t) (.tag t)
  | tuple : Views ts vs → View (.tuple ts) (.tuple vs)
  | left : View a v → View (.union a b) v
  | right : View b v → View (.union a b) v
  | thunk : View (.thunk r) (.thunk c)
  | roll : View (.mu x t) (.roll v)
inductive Views : List VTy → List Val → Prop where
  | nil : Views [] []
  | cons : View t v → Views ts vs → Views (t :: ts) (v :: vs)
end

theorem view_sub {a b} (h : SubV a b) : ∀ v, View a v → View b v := by
  refine SubV.rec
    (motive_1 := fun a b _ => ∀ v, View a v → View b v)
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun as bs _ => ∀ vs, Views as vs → Views bs vs)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  · intro t v hv; exact hv
  · intro a b c ha hb iha ihb v hv
    exact ihb v (iha v hv)
  · intro t v hv; cases hv
  · intro a b v hv; exact .left hv
  · intro a b v hv; exact .right hv
  · intro a t b ha hb iha ihb v hv
    cases hv with
    | left hv => exact iha v hv
    | right hv => exact ihb v hv
  · intro as bs hh ih v hv
    cases hv with
    | tuple ht => exact .tuple (ih _ ht)
  · intro r s hh ih v hv
    cases hv; exact .thunk
  · intro vs hv; cases hv; exact .nil
  · intro a b as bs hh ht ihh iht vs hv
    cases hv with
    | cons hv ht => exact .cons (ihh _ hv) (iht _ ht)

theorem shape_view {t v} (h : Shape t v) : View t v := by
  induction h using Shape.rec (motive_2 := fun ts vs _ => Views ts vs)
  case tag => exact .tag
  case tuple hh ih => exact .tuple ih
  case thunk => exact .thunk
  case roll => exact .roll
  case sub hh hs ih => exact view_sub hs _ ih
  case nil => exact .nil
  case cons hh ht ihh iht => exact .cons ihh iht

end Lumo.Soundness.Core
