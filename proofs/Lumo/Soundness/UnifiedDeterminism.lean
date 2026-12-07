import Lumo.Soundness.UnifiedSoundness

set_option linter.unusedSimpArgs false

/-! Determinism of the unified small-step relation. Every step reduces one head redex
under one active context. On a term whose bundles and handler frames are unambiguous,
two steps from the same term agree, except that a `with` block may pick different
fresh boundary labels. -/
namespace Lumo.Soundness.Unified

/-- The `Step` rules other than `context`. -/
inductive Head (p : Program) : Scope → List Nat → Comp → Comp → Prop where
  | letReturn : Head p s allocated (.letE (.ret v) b) (instantiate b [v] [])
  | forceThunk : Head p s allocated (.force (.thunk c)) c
  | beta : vs.length = ts.length → cs.length = rs.length →
      Head p s allocated (.app (.fn es ts rs b) vs cs)
        (instantiate b vs cs)
  | global : d ∈ p.declarations → References d.capabilities refs → CapValues caps refs →
      Head p s allocated (.global d.name caps) (d.toFn refs)
  | globalValues : ValuesEval caps caps' → caps ≠ caps' →
      Head p s allocated (.global n caps) (.global n caps')
  | bundleApp : (tag, c) ∈ fs → Head p s allocated (.bundleApp (.bundle fs) tag) c
  | matchCase : ValueEval v v → bs = pre ++ (pat, b) :: post →
      (∀ p body, (p, body) ∈ pre → ¬ ∃ caps, Matches p v caps) →
      CasePattern pat → Matches pat v captures →
      Head p s allocated (.matchE v bs) (instantiate b captures [])
  | dup : Head p s allocated (.dup v b) (instantiate b [v] [])
  | drop : Head p s allocated (.drop v) (.ret (.tuple []))
  | forceValue : ValueEval v w → v ≠ w → Head p s allocated (.force v) (.force w)
  | matchValue : ValueEval v w → v ≠ w → Head p s allocated (.matchE v bs) (.matchE w bs)
  | destructure : l ∉ allocated → l ∉ Scope.labels s → Fresh l (.withE bs b) → Ready l bs cs →
      Head p s allocated (.withE bs b)
        (.frame l (Bindings.names bs) cs (instantiate b (capValues l (Bindings.names bs)) []))
  | perform : Active e → Clause.mk a op ts b ∈ cs → vs.length = ts.length →
      Head p s allocated (.frame l ns cs (e.plug (.perform (.cap l a cap) op vs)))
        (.frame l ns cs (e.plug (instantiate b vs [])))
  | performValue : ValueEval v w → v ≠ w →
      Head p s allocated (.perform v op vs) (.perform w op vs)
  | withReturn : Head p s allocated (.frame l ns cs (.ret v)) (.ret v)
  | abort : Active e → Head p s allocated (.frame l ns cs (e.plug (.abortAt l v))) (.ret v)

theorem Context.comp_scope (e f : Context) (s : Scope) : (e.comp f).scope s = f.scope (e.scope s) := by
  induction e generalizing s <;> simp_all [Context.comp, Context.scope]

theorem Context.comp_hole (e : Context) : e.comp .hole = e := by
  induction e <;> simp_all [Context.comp]

theorem step_decompose (h : Step p s allocated c c') :
    ∃ e r r' al, Active e ∧ c = e.plug r ∧ c' = e.plug r' ∧ Head p (e.scope s) al r r' := by
  induction h with
  | letReturn => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .letReturn⟩
  | forceThunk => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .forceThunk⟩
  | beta h1 h2 => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .beta h1 h2⟩
  | global h1 h2 h3 => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .global h1 h2 h3⟩
  | globalValues h1 h2 => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .globalValues h1 h2⟩
  | bundleApp h1 => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .bundleApp h1⟩
  | matchCase h1 h2 h3 h4 h5 => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .matchCase h1 h2 h3 h4 h5⟩
  | dup => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .dup⟩
  | drop => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .drop⟩
  | forceValue h1 h2 => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .forceValue h1 h2⟩
  | matchValue h1 h2 => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .matchValue h1 h2⟩
  | destructure h1 h2 h3 h4 => exact ⟨.hole, _, _, _, .hole, rfl, rfl, .destructure h1 h2 h3 h4⟩
  | perform h1 h2 h3 => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .perform h1 h2 h3⟩
  | performValue h1 h2 => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .performValue h1 h2⟩
  | withReturn => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .withReturn⟩
  | abort h1 => exact ⟨.hole, _, _, [], .hole, rfl, rfl, .abort h1⟩
  | context he _ ih =>
    obtain ⟨f, r, r', al, hf, rfl, rfl, hh⟩ := ih
    exact ⟨_, r, r', al, he.comp hf, (Context.comp_plug _ _ _).symm, (Context.comp_plug _ _ _).symm,
      by rw [Context.comp_scope]; exact hh⟩

/-! Context shapes. -/

/-- The term formers an active context can plug into. -/
def Comp.layer : Comp → Bool
  | .letE .. | .app .. | .bundleApp .. | .frame .. | .withE .. => true
  | _ => false

theorem plug_layer {e : Context} (h : (e.plug c).layer = false) : e = .hole := by
  cases e <;> simp_all [Context.plug, Comp.layer]

theorem plug_eq_nonlayer {e : Context} (h : e.plug c = d) (hd : d.layer = false) : e = .hole ∧ c = d := by
  have he : e = .hole := plug_layer (by rw [h]; exact hd)
  subst he; exact ⟨rfl, h⟩

theorem handlersDone_append_cons (h : HandlersDone (xs ++ b :: ys)) : ∃ ns r cs, b = .mk ns (.handler r cs) :=
  h b (List.mem_append_right _ List.mem_cons_self)

theorem bindings_split {done done' rest rest' : List Binding}
    (hd : HandlersDone done) (hd' : HandlersDone done') (hc : NotHandler c) (hc' : NotHandler c')
    (h : done ++ .mk ns c :: rest = done' ++ .mk ns' c' :: rest') :
    done = done' ∧ ns = ns' ∧ c = c' ∧ rest = rest' := by
  induction done generalizing done' with
  | nil =>
    cases done' with
    | nil => simp at h; exact ⟨rfl, h.1.1, h.1.2, h.2⟩
    | cons d ds =>
      simp at h; obtain ⟨rfl, -⟩ := h
      obtain ⟨_, r, cs, he⟩ := hd' _ List.mem_cons_self
      cases he; exact absurd rfl (hc r cs)
  | cons d ds ih =>
    cases done' with
    | nil =>
      simp at h; obtain ⟨rfl, -⟩ := h
      obtain ⟨_, r, cs, he⟩ := hd _ List.mem_cons_self
      cases he; exact absurd rfl (hc' r cs)
    | cons d' ds' =>
      simp at h; obtain ⟨rfl, h⟩ := h
      obtain ⟨h1, h2, h3, h4⟩ := ih (fun b hb => hd b (List.mem_cons_of_mem _ hb))
        (fun b hb => hd' b (List.mem_cons_of_mem _ hb)) h
      exact ⟨by rw [h1], h2, h3, h4⟩

/-- Two decompositions of one term nest: one context extends the other. -/
theorem plug_prefix (he : Active e) (hf : Active f) (hc : NotHandler c) (hd : NotHandler d)
    (h : e.plug c = f.plug d) :
    (∃ g, Active g ∧ f = e.comp g ∧ c = g.plug d) ∨ (∃ g, Active g ∧ e = f.comp g ∧ d = g.plug c) := by
  induction he generalizing f with
  | hole => exact .inl ⟨f, hf, rfl, h⟩
  | letE he ih =>
    cases hf with
    | hole => exact .inr ⟨_, .letE he, rfl, h.symm⟩
    | letE hf =>
      simp [Context.plug] at h; obtain ⟨h1, rfl⟩ := h
      rcases ih hf h1 with ⟨g, hg, rfl, h2⟩ | ⟨g, hg, rfl, h2⟩
      · exact .inl ⟨g, hg, rfl, h2⟩
      · exact .inr ⟨g, hg, rfl, h2⟩
    | _ => simp [Context.plug] at h
  | app he ih =>
    cases hf with
    | hole => exact .inr ⟨_, .app he, rfl, h.symm⟩
    | app hf =>
      simp [Context.plug] at h; obtain ⟨h1, rfl, rfl⟩ := h
      rcases ih hf h1 with ⟨g, hg, rfl, h2⟩ | ⟨g, hg, rfl, h2⟩
      · exact .inl ⟨g, hg, rfl, h2⟩
      · exact .inr ⟨g, hg, rfl, h2⟩
    | _ => simp [Context.plug] at h
  | bundleApp he ih =>
    cases hf with
    | hole => exact .inr ⟨_, .bundleApp he, rfl, h.symm⟩
    | bundleApp hf =>
      simp [Context.plug] at h; obtain ⟨h1, rfl⟩ := h
      rcases ih hf h1 with ⟨g, hg, rfl, h2⟩ | ⟨g, hg, rfl, h2⟩
      · exact .inl ⟨g, hg, rfl, h2⟩
      · exact .inr ⟨g, hg, rfl, h2⟩
    | _ => simp [Context.plug] at h
  | frame he ih =>
    cases hf with
    | hole => exact .inr ⟨_, .frame he, rfl, h.symm⟩
    | frame hf =>
      simp [Context.plug] at h; obtain ⟨rfl, rfl, rfl, h1⟩ := h
      rcases ih hf h1 with ⟨g, hg, rfl, h2⟩ | ⟨g, hg, rfl, h2⟩
      · exact .inl ⟨g, hg, rfl, h2⟩
      · exact .inr ⟨g, hg, rfl, h2⟩
    | _ => simp [Context.plug] at h
  | binding hdone he ih =>
    cases hf with
    | hole => exact .inr ⟨_, .binding hdone he, rfl, h.symm⟩
    | binding hdone' hf =>
      simp [Context.plug] at h; obtain ⟨h1, rfl⟩ := h
      obtain ⟨rfl, rfl, h2, rfl⟩ := bindings_split hdone hdone'
        (context_nonhandler he hc) (context_nonhandler hf hd) h1
      rcases ih hf h2 with ⟨g, hg, rfl, h3⟩ | ⟨g, hg, rfl, h3⟩
      · exact .inl ⟨g, hg, rfl, h3⟩
      · exact .inr ⟨g, hg, rfl, h3⟩
    | _ => simp [Context.plug] at h

/-! Escaping operations: a `perform` on a boundary's capability or an `abortAt` it. -/

def Escapes (l : Nat) (x : Comp) : Prop :=
  (∃ a cap op vs, x = .perform (.cap l a cap) op vs) ∨ ∃ v, x = .abortAt l v

theorem Escapes.layer (h : Escapes l x) : x.layer = false := by
  rcases h with ⟨_, _, _, _, rfl⟩ | ⟨_, rfl⟩ <;> rfl

theorem Escapes.notHandler (h : Escapes l x) : NotHandler x := by
  rcases h with ⟨_, _, _, _, rfl⟩ | ⟨_, rfl⟩ <;> intro _ _ h <;> cases h

theorem plug_escapes_eq (he : Active e) (hf : Active f) (hx : Escapes l x) (hy : Escapes k y)
    (h : e.plug x = f.plug y) : e = f ∧ x = y := by
  rcases plug_prefix he hf hx.notHandler hy.notHandler h with ⟨g, _, rfl, h2⟩ | ⟨g, _, rfl, h2⟩
  · obtain ⟨rfl, rfl⟩ := plug_eq_nonlayer h2.symm hx.layer
    exact ⟨(Context.comp_hole _).symm, rfl⟩
  · obtain ⟨rfl, rfl⟩ := plug_eq_nonlayer h2.symm hy.layer
    exact ⟨Context.comp_hole _, rfl⟩

theorem Active.frame_inv (h : Active (.frame l ns cs e)) : Active e := by
  cases h; assumption

theorem head_notHandler (h : Head p s al c c') : NotHandler c := by
  cases h <;> intro _ _ h <;> cases h

theorem head_not_terminal (h : Head p s al c c') : ¬ Terminal c := by
  intro ht; cases ht <;> cases h

theorem head_not_escapes (h : Head p s al c c') : ¬ Escapes l c := by
  rintro (⟨a, cap, op, vs, rfl⟩ | ⟨v, rfl⟩)
  · cases h with
    | performValue he hne => cases he; exact hne rfl
  · cases h

theorem ready_handlers (h : Ready l bs cs) : HandlersDone bs := by
  induction h with
  | nil => intro _ h; cases h
  | cons _ ih =>
    intro b hb
    rcases List.mem_cons.mp hb with rfl | hb
    · exact ⟨_, _, _, rfl⟩
    · exact ih b hb

/-- A head redex below a proper context sits under a frame that catches an escaping
operation of that frame's boundary. -/
theorem head_inner (h : Head p s al (k.plug x) r) (hk : Active k) (hne : k ≠ .hole) (hx : ¬ Terminal x) :
    ∃ l ns cs k' e y, k = .frame l ns cs k' ∧ Active e ∧ k'.plug x = e.plug y ∧ Escapes l y := by
  have shallow : ∀ {k' : Context} {d : Comp}, k'.plug x = d → d.layer = false → Terminal d → False := by
    intro k' d hd hl ht
    obtain ⟨-, rfl⟩ := plug_eq_nonlayer hd hl
    exact hx ht
  cases hk with
  | hole => exact absurd rfl hne
  | letE hk =>
    generalize hc : (Context.letE _ _).plug x = c at h
    cases h <;> simp [Context.plug] at hc
    exact (shallow hc.1 rfl .ret).elim
  | app hk =>
    generalize hc : (Context.app _ _ _).plug x = c at h
    cases h <;> simp [Context.plug] at hc
    exact (shallow hc.1 rfl .fn).elim
  | bundleApp hk =>
    generalize hc : (Context.bundleApp _ _).plug x = c at h
    cases h <;> simp [Context.plug] at hc
    exact (shallow hc.1 rfl .bundle).elim
  | binding hdone hk =>
    generalize hc : (Context.binding _ _ _ _ _).plug x = c at h
    cases h <;> simp [Context.plug] at hc
    obtain ⟨hc, rfl⟩ := hc
    subst hc
    obtain ⟨_, r, cs, hb⟩ := handlersDone_append_cons (ready_handlers ‹Ready _ _ _›)
    simp at hb
    exact (shallow hb.2 rfl .handler).elim
  | frame hk =>
    generalize hc : (Context.frame _ _ _ _).plug x = c at h
    cases h <;> simp [Context.plug] at hc
    · obtain ⟨rfl, rfl, rfl, hc⟩ := hc
      exact ⟨_, _, _, _, _, _, rfl, by assumption, hc, .inl ⟨_, _, _, _, rfl⟩⟩
    · exact (shallow hc.2.2.2 rfl .ret).elim
    · obtain ⟨rfl, rfl, rfl, hc⟩ := hc
      exact ⟨_, _, _, _, _, _, rfl, by assumption, hc, .inr ⟨_, rfl⟩⟩

/-! Unambiguous terms. -/

/-- No active frame encloses another active frame with the same boundary. -/
def NoShadow (x : Comp) : Prop :=
  ∀ l ns cs f ns' cs' y, Active f → x ≠ .frame l ns cs (f.plug (.frame l ns' cs' y))

/-- Each redex position has distinct bundle tags and one handler clause per operation. -/
def HeadOK (x : Comp) : Prop :=
  (∀ fs tag, x = .bundleApp (.bundle fs) tag → (fs.map Prod.fst).Nodup) ∧
  (∀ l ns cs b, x = .frame l ns cs b → (Clauses.keys cs).Nodup)

def Unambiguous (c : Comp) : Prop :=
  ∀ e x, Active e → c = e.plug x → NoShadow x ∧ HeadOK x

theorem Unambiguous.context (h : Unambiguous (e.plug x)) (he : Active e) : Unambiguous x := by
  intro f y hf rfl
  exact h (e.comp f) y (he.comp hf) (Context.comp_plug _ _ _).symm

/-- Under an unambiguous term, a head redex contains no other head redex. -/
theorem head_minimal (h1 : Head p s al (g.plug r) r1) (h2 : Head p s' al' r r2) (hg : Active g)
    (hns : NoShadow (g.plug r)) : g = .hole := by
  refine Classical.byContradiction fun hne => ?_
  obtain ⟨l, ns, cs, g', e, y, rfl, he, heq, hy⟩ := head_inner h1 hg hne (head_not_terminal h2)
  cases hg with
  | frame hg' =>
  rcases plug_prefix hg' he (head_notHandler h2) hy.notHandler heq with ⟨k, hk, rfl, hr⟩ | ⟨k, hk, rfl, hr⟩
  · by_cases hk0 : k = .hole
    · subst hk0; simp [Context.plug] at hr; subst hr; exact head_not_escapes h2 hy
    · rw [hr] at h2
      obtain ⟨l', ns', cs', k', e', y', rfl, he', heq', hy'⟩ :=
        head_inner h2 hk hk0 (fun ht => by
          rcases hy with ⟨_, _, _, _, rfl⟩ | ⟨_, rfl⟩ <;> cases ht)
      obtain ⟨rfl, rfl⟩ := plug_escapes_eq hk.frame_inv he' hy hy' heq'
      have hll : l = l' := by
        rcases hy with ⟨_, _, _, _, rfl⟩ | ⟨_, rfl⟩ <;>
          rcases hy' with ⟨_, _, _, _, h⟩ | ⟨_, h⟩ <;> cases h <;> rfl
      subst hll
      exact hns l ns cs g' ns' cs' (k'.plug y) hg' (by rw [hr]; simp [Context.plug])
  · obtain ⟨rfl, rfl⟩ := plug_eq_nonlayer hr.symm hy.layer
    exact head_not_escapes h2 hy

/-! Head reductions are deterministic up to the fresh boundary label. -/

theorem valuesEval_deterministic : ∀ {vs ws ws' : List Val}, ValuesEval vs ws → ValuesEval vs ws' → ws' = ws
  | [], _, _, h, h' => by cases h; cases h'; rfl
  | _ :: _, _, _, h, h' => by
    cases h with
    | cons hv hvs =>
      cases h' with
      | cons hv' hvs' => rw [valueEval_deterministic hv _ hv', valuesEval_deterministic hvs hvs']

theorem capValues_eval (h : CapValues caps refs) : ValuesEval caps caps := by
  induction h with
  | nil => exact .nil
  | cons _ ih => exact .cons .cap ih

theorem capValues_functional (h : CapValues caps r1) (h' : CapValues caps r2) : r1 = r2 := by
  induction h generalizing r2 with
  | nil => cases h'; rfl
  | cons _ ih => cases h' with | cons h' => rw [ih h']

theorem matches_deterministic (h : Matches pat v xs) : ∀ ys, Matches pat v ys → ys = xs := by
  induction h using Matches.rec
    (motive_2 := fun ps vs xs _ => ∀ ys, MatchFields ps vs ys → ys = xs)
  all_goals intros
  all_goals rename_i hh
  all_goals cases hh
  all_goals try simp_all

theorem nodup_map_inj {f : α → β} : ∀ {l : List α}, (l.map f).Nodup → x ∈ l → y ∈ l → f x = f y → x = y
  | [], _, hx, _, _ => by cases hx
  | a :: l, hn, hx, hy, he => by
    simp only [List.map_cons, List.nodup_cons, List.mem_map] at hn
    rcases List.mem_cons.mp hx with rfl | hx1 <;> rcases List.mem_cons.mp hy with rfl | hy1
    · rfl
    · exact absurd ⟨y, hy1, he.symm⟩ hn.1
    · exact absurd ⟨x, hx1, he⟩ hn.1
    · exact nodup_map_inj hn.2 hx1 hy1 he

theorem first_match {pre pre' post post' : List (Pat × Comp)}
    (h : pre ++ (pat, b) :: post = pre' ++ (pat', b') :: post')
    (hpre : ∀ p body, (p, body) ∈ pre → ¬ ∃ caps, Matches p v caps)
    (hpre' : ∀ p body, (p, body) ∈ pre' → ¬ ∃ caps, Matches p v caps)
    (hm : Matches pat v xs) (hm' : Matches pat' v ys) : pat = pat' ∧ b = b' := by
  induction pre generalizing pre' with
  | nil =>
    cases pre' with
    | nil => simp at h; exact ⟨h.1.1, h.1.2⟩
    | cons q qs =>
      simp at h; obtain ⟨rfl, -⟩ := h
      exact absurd ⟨_, hm⟩ (hpre' _ _ List.mem_cons_self)
  | cons q qs ih =>
    cases pre' with
    | nil =>
      simp at h; obtain ⟨rfl, -⟩ := h
      exact absurd ⟨_, hm'⟩ (hpre _ _ List.mem_cons_self)
    | cons q' qs' =>
      simp at h; obtain ⟨rfl, h⟩ := h
      exact ih h (fun p body hm => hpre p body (List.mem_cons_of_mem _ hm))
        (fun p body hm => hpre' p body (List.mem_cons_of_mem _ hm))

theorem decl_unique {p : Program} {d d' : Decl} (hp : p.WellTyped) (hd : d ∈ p.declarations) (hd' : d' ∈ p.declarations)
    (h : d.name = d'.name) : d = d' := by
  have hn := hp.1.2.1
  simp only [Program.signature, List.map_map] at hn
  exact nodup_map_inj hn hd hd' h

/-- The result of destructuring `with bs b` at boundary `l`. -/
def destructured (l : Nat) (bs : List Binding) (cs : List Clause) (b : Comp) : Comp :=
  .frame l (Bindings.names bs) cs (instantiate b (capValues l (Bindings.names bs)) [])

theorem head_deterministic (hp : p.WellTyped) (hok : HeadOK r)
    (h1 : Head p s al r r1) (h2 : Head p s al' r r2) :
    r1 = r2 ∨ ∃ bs b l1 l2 cs1 cs2, r = .withE bs b ∧ Ready l1 bs cs1 ∧ Ready l2 bs cs2 ∧
      r1 = destructured l1 bs cs1 b ∧ r2 = destructured l2 bs cs2 b := by
  generalize hx : r = x at h2
  cases h1 with
  | letReturn => cases h2 <;> simp at hx; obtain ⟨rfl, rfl⟩ := hx; exact .inl rfl
  | forceThunk =>
    cases h2 <;> simp at hx
    · subst hx; exact .inl rfl
    · rename_i he hne; subst hx; cases he; exact absurd rfl hne
  | beta => cases h2 <;> simp at hx; obtain ⟨⟨rfl, rfl, rfl, rfl⟩, rfl, rfl⟩ := hx; exact .inl rfl
  | global hd hrf hcv =>
    cases h2 <;> simp at hx
    · rename_i hd' _ hcv'
      obtain ⟨hn, rfl⟩ := hx
      obtain rfl := decl_unique hp hd hd' hn
      rw [capValues_functional hcv hcv']; exact .inl rfl
    · rename_i he hne
      obtain ⟨rfl, rfl⟩ := hx
      exact absurd (valuesEval_deterministic (capValues_eval hcv) he).symm hne
  | globalValues he hne =>
    cases h2 <;> simp at hx
    · rename_i _ hcv
      obtain ⟨rfl, rfl⟩ := hx
      exact absurd (valuesEval_deterministic (capValues_eval hcv) he).symm hne
    · rename_i he' _
      obtain ⟨rfl, rfl⟩ := hx
      rw [valuesEval_deterministic he he']; exact .inl rfl
  | bundleApp hm =>
    cases h2 <;> simp at hx
    obtain ⟨rfl, rfl⟩ := hx
    rename_i hm'
    exact .inl (congrArg Prod.snd (nodup_map_inj (hok.1 _ _ rfl) hm hm' rfl))
  | matchCase hv hbs hpre hpat hm =>
    cases h2 <;> simp at hx
    · rename_i hbs' hpre' _ hm'
      obtain ⟨rfl, rfl⟩ := hx
      subst hbs
      obtain ⟨rfl, rfl⟩ := first_match hbs' hpre hpre' hm hm'
      rw [matches_deterministic hm _ hm']; exact .inl rfl
    · rename_i he hne
      obtain ⟨rfl, rfl⟩ := hx
      exact absurd (valueEval_deterministic hv _ he).symm hne
  | dup => cases h2 <;> simp at hx; obtain ⟨rfl, rfl⟩ := hx; exact .inl rfl
  | drop => cases h2 <;> simp at hx; subst hx; exact .inl rfl
  | forceValue he hne =>
    cases h2 <;> simp at hx
    · subst hx; cases he; exact absurd rfl hne
    · rename_i he' _; subst hx; rw [valueEval_deterministic he _ he']; exact .inl rfl
  | matchValue he hne =>
    cases h2 <;> simp at hx
    · rename_i hv _ _ _ _
      obtain ⟨rfl, rfl⟩ := hx
      exact absurd (valueEval_deterministic hv _ he).symm hne
    · rename_i he' _
      obtain ⟨rfl, rfl⟩ := hx
      rw [valueEval_deterministic he _ he']; exact .inl rfl
  | destructure _ _ _ hr =>
    cases h2 <;> simp at hx
    obtain ⟨rfl, rfl⟩ := hx
    exact .inr ⟨_, _, _, _, _, _, rfl, hr, ‹_›, rfl, rfl⟩
  | perform he hm _ =>
    cases h2 <;> simp at hx
    · rename_i he' hm' _
      obtain ⟨rfl, rfl, rfl, hx⟩ := hx
      obtain ⟨rfl, hP⟩ := plug_escapes_eq he he' (.inl ⟨_, _, _, _, rfl⟩) (.inl ⟨_, _, _, _, rfl⟩) hx
      simp only [Comp.perform.injEq, Val.cap.injEq] at hP
      obtain ⟨⟨-, rfl, rfl⟩, rfl, rfl⟩ := hP
      have := nodup_map_inj (f := Clause.key) (hok.2 _ _ _ _ rfl) hm hm' rfl
      cases this; exact .inl rfl
    · obtain ⟨rfl, rfl, rfl, hx⟩ := hx; cases (plug_eq_nonlayer hx rfl).2
    · obtain ⟨rfl, rfl, rfl, hx⟩ := hx
      cases (plug_escapes_eq he ‹_› (.inl ⟨_, _, _, _, rfl⟩) (.inr ⟨_, rfl⟩) hx).2
  | performValue he hne =>
    cases h2 <;> simp at hx
    rename_i he' _
    obtain ⟨rfl, rfl, rfl⟩ := hx
    rw [valueEval_deterministic he _ he']; exact .inl rfl
  | withReturn =>
    cases h2 <;> simp at hx
    · obtain ⟨rfl, rfl, rfl, hx⟩ := hx; cases (plug_eq_nonlayer hx.symm rfl).2
    · obtain ⟨rfl, rfl, rfl, rfl⟩ := hx; exact .inl rfl
    · obtain ⟨rfl, rfl, rfl, hx⟩ := hx; cases (plug_eq_nonlayer hx.symm rfl).2
  | abort he =>
    cases h2 <;> simp at hx
    · obtain ⟨rfl, rfl, rfl, hx⟩ := hx
      cases (plug_escapes_eq he ‹_› (.inr ⟨_, rfl⟩) (.inl ⟨_, _, _, _, rfl⟩) hx).2
    · obtain ⟨rfl, rfl, rfl, hx⟩ := hx; cases (plug_eq_nonlayer hx rfl).2
    · obtain ⟨rfl, rfl, rfl, hx⟩ := hx
      obtain ⟨rfl, hP⟩ := plug_escapes_eq he ‹_› (.inr ⟨_, rfl⟩) (.inr ⟨_, rfl⟩) hx
      simp at hP
      obtain ⟨-, rfl⟩ := hP
      exact .inl rfl

/-- Determinism: two steps from one unambiguous term agree, except that destructuring a
`with` block may choose different fresh boundary labels at the same redex. -/
theorem step_deterministic (hp : p.WellTyped) (hu : Unambiguous c)
    (h1 : Step p s al c c1) (h2 : Step p s al' c c2) :
    c1 = c2 ∨ ∃ e bs b l1 l2 cs1 cs2, Active e ∧ c = e.plug (.withE bs b) ∧
      Ready l1 bs cs1 ∧ Ready l2 bs cs2 ∧
      c1 = e.plug (destructured l1 bs cs1 b) ∧ c2 = e.plug (destructured l2 bs cs2 b) := by
  obtain ⟨e1, r1, r1', a1, he1, rfl, rfl, hh1⟩ := step_decompose h1
  obtain ⟨e2, r2, r2', a2, he2, heq, rfl, hh2⟩ := step_decompose h2
  have key : e1 = e2 ∧ r1 = r2 := by
    rcases plug_prefix he1 he2 (head_notHandler hh1) (head_notHandler hh2) heq with
      ⟨g, hg, rfl, hr⟩ | ⟨g, hg, rfl, hr⟩
    · subst hr
      obtain rfl := head_minimal hh1 hh2 hg (hu e1 _ he1 rfl).1
      exact ⟨(Context.comp_hole _).symm, rfl⟩
    · subst hr
      obtain rfl := head_minimal hh2 hh1 hg (hu e2 _ he2 heq).1
      exact ⟨Context.comp_hole _, rfl⟩
  obtain ⟨rfl, rfl⟩ := key
  rcases head_deterministic hp (hu e1 r1 he1 rfl).2 hh1 hh2 with
    h | ⟨bs, b, l1, l2, cs1, cs2, rfl, hr1, hr2, rfl, rfl⟩
  · exact .inl (by rw [h])
  · exact .inr ⟨e1, bs, b, l1, l2, cs1, cs2, he1, rfl, hr1, hr2, rfl, rfl⟩

/-! Typed terms are unambiguous: bundle and frame typing require distinct tags and
clause keys, and a frame's boundary is fresh for its scope (spec frame rule). -/

theorem typed_unambiguous (h : CompTy sig s A Γ Δ es c r m) : Unambiguous c := by
  intro e x _ hc
  subst hc
  obtain ⟨B, fs, q, mq, hx, _, _, _, _, _, _, _⟩ := focus_typing h
  obtain ⟨q', mq', hh, -⟩ := expose hx
  refine ⟨?_, ?_, ?_⟩
  · intro l ns cs f ns' cs' y _ heq
    subst heq
    obtain ⟨r, -, -, -, -, -, -, hb⟩ := hh
    obtain ⟨B', fs', q'', mq'', hy, hgrow, _, _, _, _, _, _⟩ := focus_typing hb
    obtain ⟨_, _, hh', -⟩ := expose hy
    obtain ⟨_, -, hl, -⟩ := hh'
    exact hl (List.mem_flatMap.mpr ⟨.abort l, hgrow.subset List.mem_cons_self, by simp [Resource.labels]⟩)
  · intro fs tag heq
    subst heq
    obtain ⟨ts, hb, -⟩ := hh
    obtain ⟨_, _, hh', -⟩ := expose hb
    obtain ⟨_, -, -, hn⟩ := hh'
    exact hn
  · intro l ns cs b heq
    subst heq
    obtain ⟨r, -, -, -, -, hcl, -⟩ := hh
    cases hcl
    assumption

/-- Determinism for well-typed run-time terms. -/
theorem typed_step_deterministic (hp : p.WellTyped) (h : CompTy p.signature s0 A Γ Δ es c r m)
    (h1 : Step p s al c c1) (h2 : Step p s al' c c2) :
    c1 = c2 ∨ ∃ e bs b l1 l2 cs1 cs2, Active e ∧ c = e.plug (.withE bs b) ∧
      Ready l1 bs cs1 ∧ Ready l2 bs cs2 ∧
      c1 = e.plug (destructured l1 bs cs1 b) ∧ c2 = e.plug (destructured l2 bs cs2 b) :=
  step_deterministic hp (typed_unambiguous h) h1 h2

end Lumo.Soundness.Unified
